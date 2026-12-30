/*! 待办板 todo-board · 模型工具注册。
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

import type { Context } from "whalelife";
import { TodoError, type TodoStore } from "./model.ts";

function errorResult(error: unknown) {
  if (error instanceof TodoError) return { ok: false, error: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  return { ok: false, error: "internal", message: error instanceof Error ? error.message : String(error) };
}

const commonFields = {
  project: { type: "string", maxLength: 40, description: "项目或分类，可省略" },
  assignee: { type: "string", maxLength: 40, description: "负责人，可省略" },
  dueDate: { type: "string", description: "截止日期 YYYY-MM-DD；可省略" },
  dueTime: { type: "string", description: "截止时间 HH:mm（24 小时制），需要同时有 dueDate；可省略" },
  priority: { type: "string", enum: ["low", "normal", "high"], description: "优先级，默认 normal" },
  repeat: { type: "string", enum: ["none", "daily", "weekly", "monthly"], description: "重复方式，默认 none；重复任务必须填 dueDate，完成时自动生成下一次" },
  tags: { type: "array", items: { type: "string", maxLength: 24 }, maxItems: 10, description: "可选标签" },
};

export function registerTools(ctx: Context, store: TodoStore): void {
  ctx.tools.register({
    name: "todo_add",
    description: "在「待办板」新建一条待办或工单，记录项目、负责人、截止日期/时间、优先级、重复方式和备注。待办只保存在待办板，不写作息日程或核心记忆。",
    danger: "safe",
    schema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: 200, description: "待办标题，简短明确" },
        notes: { type: "string", maxLength: 2000, description: "补充说明、验收标准或背景，可省略" },
        ...commonFields,
      },
      required: ["title"],
      additionalProperties: false,
    },
    async run(args: any, session?: any) {
      try {
        const item = await store.create(args ?? {}, { now: Date.now() });
        return { ok: true, item, today: (await store.list({ limit: 1 })).today };
      } catch (error) { return errorResult(error); }
    },
  });

  ctx.tools.register({
    name: "todo_list",
    description: "查看「待办板」里的待办，可按关键词、项目、负责人、标签、状态和截止时间筛选。默认只返回未完成待办（open）；逾期用 due=overdue，今天到期用 due=today，未来 7 天用 due=next7。同时返回全局统计，方便知道还有多少待办、逾期和今日到期。",
    danger: "safe",
    schema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 120, description: "关键词，空格分隔多个词" },
        project: { type: "string", maxLength: 40, description: "只看某个项目" },
        assignee: { type: "string", maxLength: 40, description: "只看某个负责人" },
        tag: { type: "string", maxLength: 24, description: "只看带某标签的待办" },
        status: { type: "string", enum: ["open", "all", "todo", "doing", "done"], description: "状态筛选，默认 open（todo+doing）" },
        due: { type: "string", enum: ["all", "overdue", "today", "next7", "no_date"], description: "截止筛选，默认 all" },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "最多返回数量，默认 50" },
        offset: { type: "integer", minimum: 0, maximum: 100000, description: "分页偏移，默认 0" },
        today: { type: "string", description: "可选的今天日期 YYYY-MM-DD；不填用本机当天" },
      },
      additionalProperties: false,
    },
    async run(args: any) {
      try {
        const result = await store.list(args ?? {});
        return {
          ok: true, total: result.total, count: result.items.length, today: result.today,
          stats: result.stats, projects: result.projects, assignees: result.assignees,
          items: result.items,
        };
      } catch (error) { return errorResult(error); }
    },
  });

  ctx.tools.register({
    name: "todo_update",
    description: "修改「待办板」里的一条待办，可改标题、备注、项目、负责人、截止日期/时间、优先级、重复方式、标签或状态。只传需要改的字段；把 status 改成 done 等同于完成（重复任务会自动生成下一次），不要用它伪造已完成，必须确认用户确实做了或要求完成。",
    danger: "safe",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "待办 id" },
        title: { type: "string", maxLength: 200, description: "新标题" },
        notes: { type: "string", maxLength: 2000, description: "新备注" },
        status: { type: "string", enum: ["todo", "doing", "done"], description: "新状态" },
        ...commonFields,
        dueDate: { type: "string", description: "新的截止日期 YYYY-MM-DD；传空字符串可清除" },
        dueTime: { type: "string", description: "新的截止时间 HH:mm；传空字符串可清除" },
        repeat: { type: "string", enum: ["none", "daily", "weekly", "monthly"], description: "新的重复方式" },
        priority: { type: "string", enum: ["low", "normal", "high"], description: "新的优先级" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    async run(args: any) {
      try {
        if (!args || typeof args.id !== "string") throw new TodoError("invalid", "缺少待办 id。");
        const patch = { ...args };
        delete patch.id;
        const result = await store.update(args.id, patch, { now: Date.now() });
        const today = (await store.list({ limit: 1 })).today;
        return { ok: true, item: result.item, nextTask: result.nextTask, today };
      } catch (error) { return errorResult(error); }
    },
  });

  ctx.tools.register({
    name: "todo_complete",
    description: "把「待办板」里的一条待办标记为已完成。重复任务完成时会在返回的 nextTask 里自动生成下一次待办。只应在用户确认已经做完或明确要求标记完成时调用，并在回复里以工具返回的实际结果为准。",
    danger: "safe",
    schema: {
      type: "object",
      properties: { id: { type: "string", description: "要完成的待办 id" } },
      required: ["id"],
      additionalProperties: false,
    },
    async run(args: any) {
      try {
        if (!args || typeof args.id !== "string") throw new TodoError("invalid", "缺少待办 id。");
        const result = await store.complete(args.id, { now: Date.now() });
        const today = (await store.list({ limit: 1 })).today;
        return { ok: true, completed: true, item: result.item, nextTask: result.nextTask, today };
      } catch (error) { return errorResult(error); }
    },
  });

  ctx.tools.register({
    name: "todo_remove",
    description: "从「待办板」永久删除一条待办。只有用户明确要求删除，并在回复中确认后才可调用；必须传 confirm:true，无法找到时返回 not_found，不会改动其他待办。",
    danger: "ask",
    schema: {
      type: "object",
      properties: {
        id: { type: "string", description: "要删除的待办 id" },
        confirm: { type: "boolean", description: "必须为 true，确认永久删除" },
      },
      required: ["id", "confirm"],
      additionalProperties: false,
    },
    async run(args: any) {
      try {
        if (!args || typeof args.id !== "string") throw new TodoError("invalid", "缺少待办 id。");
        const result = await store.remove(args.id, args.confirm === true);
        return { ok: true, removed: result.removed, remaining: result.remaining };
      } catch (error) { return errorResult(error); }
    },
  });
}