import test from "node:test";
import assert from "node:assert/strict";
import { TodoStore, TodoError, shiftDate, todayString, normalizeTodoData } from "../lib/model.ts";

function memoryStore(initial: any = {}) {
  let data: any = structuredClone(initial);
  let saves = 0;
  let failNext = false;
  return {
    get data() { return data; },
    get saves() { return saves; },
    failOnce() { failNext = true; },
    storage: {
      load: async () => structuredClone(data),
      save: async (next: any) => {
        if (failNext) { failNext = false; throw new Error("disk full"); }
        await new Promise((r) => setTimeout(r, 1));
        data = structuredClone(next); saves++;
      },
    },
  };
}

test("新建待办：默认值、校验与 XSS 文本按普通字符串保存", async () => {
  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  const item = await store.create({
    title: "  整理 <img src=x onerror=alert(1)> 错题  ", project: " 学习 ",
    dueDate: "2026-12-31", priority: "high", tags: "作业, 紧急, 作业", notes: "<script>x</script>",
  }, { now: Date.UTC(2026, 11, 30, 2), today: "2026-12-30" });
  assert.match(item.id, /^td_[a-f0-9]+$/);
  assert.equal(item.title, "整理 <img src=x onerror=alert(1)> 错题");
  assert.equal(item.project, "学习");
  assert.equal(item.status, "todo");
  assert.equal(item.priority, "high");
  assert.deepEqual(item.tags, ["作业", "紧急"]);
  assert.equal(item.notes, "<script>x</script>");
  assert.equal(item.overdue, false);
  await assert.rejects(() => store.create({ title: "   " }), (e: any) => e instanceof TodoError && e.code === "invalid");
  await assert.rejects(() => store.create({ title: "x", dueDate: "2026-02-30" }), /截止日期/);
  await assert.rejects(() => store.create({ title: "x", dueTime: "08:00" }), /截止日期/);
  await assert.rejects(() => store.create({ title: "x", repeat: "daily" }), /重复任务/);
  await assert.rejects(() => store.create({ title: "x", priority: "urgent" }), /优先级/);
  await assert.rejects(() => store.create({ title: "x", repeat: "yearly", dueDate: "2026-01-01" }), /重复方式/);
});

test("列表筛选、排序、统计、分页与日期状态", async () => {
  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  const base = { today: "2026-12-30", now: Date.UTC(2026, 11, 30, 2) };
  await store.create({ title: "逾期任务", project: "学习", assignee: "我", dueDate: "2026-12-28", priority: "low", tags: ["作业"] }, base);
  await store.create({ title: "今天任务", project: "短片", dueDate: "2026-12-30", dueTime: "18:00", priority: "high" }, base);
  await store.create({ title: "七天内任务", project: "学习", dueDate: "2027-01-05" }, base);
  await store.create({ title: "无日期任务", notes: "去买蓝色文件夹" }, base);
  const doing = await store.create({ title: "进行中任务", dueDate: "2026-12-29" }, base);
  await store.update(doing.id, { status: "doing" }, base);
  const done = await store.create({ title: "已完成任务" }, base);
  await store.complete(done.id, base);

  const all = await store.list({ status: "all", today: "2026-12-30" });
  assert.equal(all.total, 6);
  assert.equal(all.stats.total, 6);
  assert.equal(all.stats.open, 5);
  assert.equal(all.stats.done, 1);
  assert.equal(all.stats.doing, 1);
  assert.equal(all.stats.overdue, 2);
  assert.equal(all.stats.dueToday, 1);
  assert.equal(all.stats.dueNext7, 2);
  assert.equal(all.stats.noDueDate, 1);
  assert.ok(all.stats && all.summary);
  assert.deepEqual(all.projects, ["学习", "短片"]);

  const open = await store.list({ status: "open", today: "2026-12-30" });
  assert.equal(open.total, 5);
  assert.ok(open.items.every((x: any) => x.status !== "done"));
  // 逾期的优先，且按截止日期升序
  assert.equal(open.items[0].title, "进行中任务");
  assert.equal(open.items[0].status, "doing");

  const overdue = await store.list({ due: "overdue", today: "2026-12-30" });
  assert.deepEqual(overdue.items.map((x: any) => x.title).sort(), ["逾期任务", "进行中任务"].sort());
  const today = await store.list({ due: "today", today: "2026-12-30" });
  assert.equal(today.total, 1);
  assert.equal(today.items[0].title, "今天任务");
  assert.equal(today.items[0].dueToday, true);
  const next7 = await store.list({ due: "next7", today: "2026-12-30" });
  assert.equal(next7.total, 2);
  const noDate = await store.list({ due: "no_date", today: "2026-12-30" });
  assert.equal(noDate.total, 1);
  const query = await store.list({ query: "文件夹 蓝色", today: "2026-12-30" });
  assert.equal(query.total, 1);
  const paginated = await store.list({ status: "all", limit: 2, offset: 2, today: "2026-12-30" });
  assert.equal(paginated.items.length, 2);
  assert.equal(paginated.total, 6);
  assert.equal((await store.list({ project: "学习", today: "2026-12-30" })).total, 2);
  assert.equal((await store.list({ tag: "作业", today: "2026-12-30" })).total, 1);
});

test("重复任务：周期顺延、月末夹紧、补完成只生成一次下一次", async () => {
  assert.equal(shiftDate("2026-12-30", "daily"), "2026-12-31");
  assert.equal(shiftDate("2026-12-31", "weekly"), "2027-01-07");
  assert.equal(shiftDate("2026-01-31", "monthly"), "2026-02-28");
  assert.equal(shiftDate("2024-01-31", "monthly"), "2024-02-29");
  assert.equal(shiftDate("2026-03-01", "none"), "2026-03-01");

  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  const opts = { now: Date.UTC(2026, 11, 30, 2), today: "2026-12-30" };
  const daily = await store.create({ title: "吃药", dueDate: "2026-12-20", dueTime: "08:00", repeat: "daily", project: "生活" }, opts);
  const result = await store.complete(daily.id, opts);
  assert.equal(result.item.status, "done");
  assert.equal(result.nextTask.status, "todo");
  assert.equal(result.nextTask.dueDate, "2026-12-31");
  assert.equal(result.nextTask.dueTime, "08:00");
  assert.notEqual(result.nextTask.id, daily.id);
  const again = await store.complete(daily.id, opts);
  assert.equal(again.nextTask, null);
  const open = await store.list({ status: "open", today: "2026-12-30" });
  assert.equal(open.total, 1);

  const monthly = await store.create({ title: "月报", dueDate: "2026-01-31", repeat: "monthly" }, { today: "2026-01-31" });
  const nextMonth = await store.complete(monthly.id, { today: "2026-01-31" });
  assert.equal(nextMonth.nextTask.dueDate, "2026-02-28");
});

test("删除确认、状态修改与保存失败回滚", async () => {
  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  const item = await store.create({ title: "待删" });
  await assert.rejects(() => store.remove(item.id, false), /确认/);
  await assert.rejects(() => store.remove("td_missing", true), (e: any) => e.code === "not_found");
  const removed = await store.remove(item.id, true);
  assert.equal(removed.remaining, 0);
  await assert.rejects(() => store.get(item.id), (e: any) => e.code === "not_found");
  await assert.rejects(() => store.update("td_missing", { title: "x" }), (e: any) => e.code === "not_found");
  const keep = await store.create({ title: "保留" });
  mem.failOnce();
  await assert.rejects(() => store.update(keep.id, { title: "改坏了" }), /disk full/);
  assert.equal((await store.get(keep.id)).title, "保留");
});

test("并发创建串行落盘不丢数据", async () => {
  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.create({ title: "并发" + i })));
  assert.equal((await store.list({ status: "all", limit: 100 })).total, 20);
  assert.equal(mem.data.tasks.length, 20);
  assert.equal(mem.data.revision, 20);
});

test("导入导出：格式、去重、replace 与整批校验回滚", async () => {
  const mem = memoryStore();
  const store = new TodoStore(mem.storage);
  const a = await store.create({ title: "甲", dueDate: "2026-12-31" });
  const b = await store.create({ title: "乙", tags: ["标签"] });
  const exported = await store.exportData();
  assert.equal(exported.format, "whalelife-todo-board");
  assert.equal(exported.tasks.length, 2);
  const result = await store.importData(exported, "merge");
  assert.deepEqual(result, { added: 0, skipped: 2, total: 2 });
  const incoming = { tasks: [{ title: "丙" }, { ...a, id: "td_imported1", title: "导入甲" }] };
  const merged = await store.importData(incoming, "merge");
  assert.deepEqual(merged, { added: 2, skipped: 0, total: 4 });
  await assert.rejects(() => store.importData({ tasks: [{ title: "好" }, { title: "" }] }, "merge"), /整批未导入/);
  assert.equal((await store.list({ status: "all", limit: 100 })).total, 4);
  const before = mem.data.tasks.length;
  await assert.rejects(() => store.importData({ tasks: [{ title: "合法" }, { title: "   " }] }, "replace"), /整批未导入/);
  assert.equal(mem.data.tasks.length, before);
  const replaced = await store.importData({ tasks: [{ title: "只剩我" }] }, "replace");
  assert.equal(replaced.total, 1);
  await assert.rejects(() => store.importData({ nope: true }, "merge"), /缺少待办列表/);
});

test("损坏数据归一化与本地日期字符串", () => {
  const normalized = normalizeTodoData({
    revision: -3,
    tasks: [
      { id: "bad", title: "可用任务", status: "nope", priority: "nope", dueDate: "2026-13-01", repeat: "daily", tags: ["a", "a", 3] },
      { title: "" }, null, "string", { id: "td_aaaaaaaa", title: "一" }, { id: "td_aaaaaaaa", title: "二" },
    ],
  });
  assert.equal(normalized.revision, 0);
  assert.equal(normalized.tasks.length, 2);
  assert.equal(normalized.tasks[0].status, "todo");
  assert.equal(normalized.tasks[0].dueDate, null);
  assert.equal(normalized.tasks[0].repeat, "none");
  assert.deepEqual(normalized.tasks[0].tags, ["a"]);
  assert.equal(normalizeTodoData(null).tasks.length, 0);
  const local = new Date(2026, 11, 30, 23, 30);
  assert.equal(todayString(local.getTime()), "2026-12-30");
});