(() => {
  "use strict";
  const API = "/plugins/todo-board/api/";
  const PAGE_SIZE = 30;
  const state = { query: "", project: "", assignee: "", status: "open", due: "all", offset: 0, total: 0, items: [] };
  const $ = (id) => document.getElementById(id);
  const els = {
    badge: $("countBadge"), statOpen: $("statOpen"), statDoing: $("statDoing"), statToday: $("statToday"),
    statOverdue: $("statOverdue"), statDone: $("statDone"), formTitle: $("formTitle"), taskId: $("taskId"),
    title: $("titleInput"), project: $("projectInput"), assignee: $("assigneeInput"), dueDate: $("dueDateInput"),
    dueTime: $("dueTimeInput"), priority: $("priorityInput"), repeat: $("repeatInput"), tags: $("tagsInput"),
    notes: $("notesInput"), saveBtn: $("saveBtn"), cancelEdit: $("cancelEditBtn"), notice: $("notice"), error: $("error"),
    search: $("searchInput"), statusFilter: $("statusFilter"), dueFilter: $("dueFilter"), projectFilter: $("projectFilter"),
    assigneeFilter: $("assigneeFilter"), list: $("taskList"), listHint: $("listHint"), pager: $("pager"),
    pageInfo: $("pageInfo"), prevBtn: $("prevBtn"), nextBtn: $("nextBtn"), exportBtn: $("exportBtn"), importFile: $("importFile")
  };

  function setMessage(node, text) { node.textContent = text; node.hidden = !text; }
  function clearMessages() { setMessage(els.notice, ""); setMessage(els.error, ""); }
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  async function api(path, body) {
    const res = await fetch(API + path, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || !data || data.ok === false) {
      const err = new Error((data && data.message) || "操作失败（HTTP " + res.status + "）");
      err.code = data && data.error; err.status = res.status; throw err;
    }
    return data;
  }

  function splitTags(text) {
    return String(text || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean).slice(0, 10);
  }

  function formPayload() {
    return {
      title: els.title.value.trim(), project: els.project.value.trim(), assignee: els.assignee.value.trim(),
      dueDate: els.dueDate.value, dueTime: els.dueTime.value, priority: els.priority.value,
      repeat: els.repeat.value, tags: splitTags(els.tags.value), notes: els.notes.value.trim()
    };
  }

  function resetForm() {
    els.taskId.value = "";
    for (const key of ["title", "project", "assignee", "dueDate", "dueTime", "tags", "notes"]) els[key].value = "";
    els.priority.value = "normal"; els.repeat.value = "none";
    els.formTitle.textContent = "记一条待办"; els.saveBtn.textContent = "加入待办板"; els.cancelEdit.hidden = true;
  }

  function startEdit(item) {
    els.taskId.value = item.id; els.title.value = item.title || ""; els.project.value = item.project || "";
    els.assignee.value = item.assignee || ""; els.dueDate.value = item.dueDate || ""; els.dueTime.value = item.dueTime || "";
    els.priority.value = item.priority || "normal"; els.repeat.value = item.repeat || "none";
    els.tags.value = (item.tags || []).join(", "); els.notes.value = item.notes || "";
    els.formTitle.textContent = "编辑待办"; els.saveBtn.textContent = "保存修改"; els.cancelEdit.hidden = false;
    clearMessages(); els.title.focus();
  }

  function dueText(item) {
    if (!item.dueDate) return "";
    const parts = ["截止 " + item.dueDate];
    if (item.dueTime) parts.push(item.dueTime);
    if (item.overdue) parts.push("已逾期");
    else if (item.dueToday) parts.push("今天到期");
    return parts.join(" ");
  }

  function repeatLabel(value) { return { daily: "每天", weekly: "每周", monthly: "每月" }[value] || ""; }
  function priorityLabel(value) { return { high: "高优先级", normal: "普通", low: "低优先级" }[value] || value; }
  function statusLabel(value) { return { todo: "待办", doing: "进行中", done: "已完成" }[value] || value; }

  function renderStats(summary) {
    els.badge.textContent = (summary.open || 0) + " 条未完成";
    els.statOpen.textContent = summary.open || 0; els.statDoing.textContent = summary.doing || 0;
    els.statToday.textContent = summary.dueToday || 0; els.statOverdue.textContent = summary.overdue || 0;
    els.statDone.textContent = summary.done || 0;
  }

  function fillSelect(select, values, placeholder, current) {
    select.replaceChildren(new Option(placeholder, ""));
    for (const value of values || []) select.append(new Option(value, value));
    select.value = (values || []).includes(current) ? current : "";
  }

  function renderTask(item) {
    const card = el("article", "todo-item" + (item.status === "done" ? " is-done" : "") + (item.overdue ? " is-overdue" : ""));
    card.dataset.id = item.id;
    const head = el("div", "todo-item-head");
    const check = el("button", "todo-check", item.status === "done" ? "✓" : "");
    check.type = "button"; check.title = item.status === "done" ? "恢复未完成" : "标记完成";
    check.setAttribute("aria-label", item.status === "done" ? "恢复未完成" : "标记完成");
    check.addEventListener("click", () => toggleDone(item));
    const title = el("h3", "todo-item-title", item.title);
    head.append(check, title);
    card.append(head);
    if (item.notes) card.append(el("p", "todo-item-notes", item.notes));

    const meta = el("div", "todo-meta");
    if (item.status !== "todo") meta.append(el("span", "todo-pill", statusLabel(item.status)));
    if (item.priority !== "normal") meta.append(el("span", "todo-pill " + item.priority, priorityLabel(item.priority)));
    if (item.dueDate) {
      const cls = item.overdue ? "todo-pill overdue" : item.dueToday ? "todo-pill today" : "todo-pill";
      const text = "截止 " + item.dueDate + (item.dueTime ? " " + item.dueTime : "") + (item.overdue ? " · 已逾期" : item.dueToday ? " · 今天" : "");
      meta.append(el("span", cls, text));
    }
    if (item.project) meta.append(el("span", "todo-pill", "项目：" + item.project));
    if (item.assignee) meta.append(el("span", "todo-pill", "负责人：" + item.assignee));
    if (item.repeat && item.repeat !== "none") meta.append(el("span", "todo-pill", repeatLabel(item.repeat)));
    for (const tag of item.tags || []) meta.append(el("span", "todo-pill", "#" + tag));
    if (meta.childNodes.length) card.append(meta);

    const actions = el("div", "todo-item-actions");
    const editBtn = el("button", "wl-btn wl-btn-ghost todo-btn-small", "编辑"); editBtn.type = "button";
    editBtn.addEventListener("click", () => startEdit(item));
    actions.append(editBtn);
    if (item.status !== "done") {
      const doingBtn = el("button", "wl-btn wl-btn-ghost todo-btn-small", item.status === "doing" ? "退回待办" : "设为进行中");
      doingBtn.type = "button";
      doingBtn.addEventListener("click", async () => {
        try { clearMessages(); await api("save", { id: item.id, status: item.status === "doing" ? "todo" : "doing" }); await load(); }
        catch (err) { setMessage(els.error, err.message); }
      });
      actions.append(doingBtn);
    }
    const delBtn = el("button", "wl-btn wl-btn-ghost todo-btn-small", "删除"); delBtn.type = "button";
    delBtn.addEventListener("click", () => removeTask(item));
    actions.append(delBtn);
    card.append(actions);
    return card;
  }

  function renderList() {
    els.list.replaceChildren();
    if (!state.items.length) {
      els.list.append(el("p", "todo-empty", "这里暂时没有符合条件的待办。"));
    } else {
      for (const item of state.items) els.list.append(renderTask(item));
    }
    els.listHint.textContent = "共 " + state.total + " 条" + (state.total > PAGE_SIZE ? "，当前显示第 " + (state.offset + 1) + "–" + Math.min(state.offset + PAGE_SIZE, state.total) + " 条" : "");
    const pages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
    const page = Math.floor(state.offset / PAGE_SIZE) + 1;
    els.pager.hidden = pages <= 1;
    els.pageInfo.textContent = "第 " + page + " / " + pages + " 页";
    els.prevBtn.disabled = state.offset <= 0; els.nextBtn.disabled = state.offset + PAGE_SIZE >= state.total;
  }

  async function load() {
    try {
      const data = await api("list", {
        query: state.query, project: state.project, assignee: state.assignee, status: state.status,
        due: state.due, limit: PAGE_SIZE, offset: state.offset
      });
      state.items = data.items || []; state.total = data.total || 0;
      renderStats(data.stats || {});
      fillSelect(els.projectFilter, data.projects, "全部项目", state.project);
      fillSelect(els.assigneeFilter, data.assignees, "全部负责人", state.assignee);
      els.projectFilter.value = state.project; els.assigneeFilter.value = state.assignee;
      renderList();
    } catch (err) { setMessage(els.error, err.message || "加载失败，请刷新重试。"); }
  }

  async function saveTask() {
    const payload = formPayload();
    if (!payload.title) { setMessage(els.error, "请先填写要做什么。"); els.title.focus(); return; }
    if (payload.dueTime && !payload.dueDate) { setMessage(els.error, "填写截止时间前需要先选截止日期。"); return; }
    if (payload.repeat !== "none" && !payload.dueDate) { setMessage(els.error, "重复任务需要填截止日期。"); return; }
    try {
      clearMessages(); els.saveBtn.disabled = true;
      const editing = !!els.taskId.value;
      const result = await api("save", editing ? { id: els.taskId.value, ...payload } : payload);
      resetForm();
      setMessage(els.notice, editing ? "已保存修改。" : "已加入待办板。");
      if (result.nextTask) setMessage(els.notice, "已完成，并已生成下一次：" + result.nextTask.dueDate);
      state.offset = 0; await load();
      setMessage(els.notice, editing ? "已保存修改。" : "已加入待办板。");
    } catch (err) { setMessage(els.error, err.message || "保存失败，请稍后重试。"); }
    finally { els.saveBtn.disabled = false; }
  }

  async function toggleDone(item) {
    try {
      clearMessages();
      if (item.status === "done") {
        await api("save", { id: item.id, status: "todo" });
        setMessage(els.notice, "已恢复为待办。");
      } else {
        const result = await api("complete", { id: item.id });
        setMessage(els.notice, result.nextTask ? "已完成，下次待办日期：" + result.nextTask.dueDate : "已标记完成。");
      }
      await load();
    } catch (err) { setMessage(els.error, err.message || "操作失败。"); }
  }

  async function removeTask(item) {
    if (!window.confirm("确定永久删除「" + item.title + "」吗？")) return;
    try {
      clearMessages(); await api("delete", { id: item.id, confirm: true });
      if (els.taskId.value === item.id) resetForm();
      setMessage(els.notice, "已删除这条待办。");
      await load();
    } catch (err) { setMessage(els.error, err.message || "删除失败。"); }
  }

  function applyQuick(key) {
    state.offset = 0;
    if (key === "open") { state.status = "open"; state.due = "all"; }
    else if (key === "today") { state.status = "open"; state.due = "today"; }
    else if (key === "next7") { state.status = "open"; state.due = "next7"; }
    else if (key === "overdue") { state.status = "open"; state.due = "overdue"; }
    else if (key === "done") { state.status = "done"; state.due = "all"; }
    els.statusFilter.value = state.status; els.dueFilter.value = state.due;
    updateQuickTabs(key); load();
  }

  function updateQuickTabs(active) {
    document.querySelectorAll(".todo-chip").forEach((btn) => btn.setAttribute("aria-pressed", btn.dataset.quick === active ? "true" : "false"));
  }

  let searchTimer = null;
  els.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = els.search.value.trim(); state.offset = 0; load(); }, 250);
  });
  els.statusFilter.addEventListener("change", () => { state.status = els.statusFilter.value; state.offset = 0; updateQuickTabs(""); load(); });
  els.dueFilter.addEventListener("change", () => { state.due = els.dueFilter.value; state.offset = 0; updateQuickTabs(""); load(); });
  els.projectFilter.addEventListener("change", () => { state.project = els.projectFilter.value; state.offset = 0; load(); });
  els.assigneeFilter.addEventListener("change", () => { state.assignee = els.assigneeFilter.value; state.offset = 0; load(); });
  els.saveBtn.addEventListener("click", saveTask);
  els.cancelEdit.addEventListener("click", () => { resetForm(); clearMessages(); });
  els.title.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); saveTask(); } });
  document.querySelectorAll(".todo-chip").forEach((btn) => btn.addEventListener("click", () => applyQuick(btn.dataset.quick)));
  els.prevBtn.addEventListener("click", () => { if (state.offset > 0) { state.offset = Math.max(0, state.offset - PAGE_SIZE); load(); } });
  els.nextBtn.addEventListener("click", () => { if (state.offset + PAGE_SIZE < state.total) { state.offset += PAGE_SIZE; load(); } });

  els.exportBtn.addEventListener("click", async () => {
    try {
      clearMessages();
      const data = await api("export", {});
      const payload = { format: data.format, version: data.version, exportedAt: data.exportedAt, tasks: data.tasks };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "待办板-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(els.notice, "已导出 JSON。");
    } catch (err) { setMessage(els.error, err.message || "导出失败。"); }
  });

  els.importFile.addEventListener("change", async () => {
    const file = els.importFile.files && els.importFile.files[0];
    if (!file) return;
    try {
      clearMessages();
      if (file.size > 32 * 1024 * 1024) throw new Error("导入文件不能超过 32MB。");
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch { throw new Error("导入文件不是有效的 JSON。"); }
      const result = await api("import", { data: parsed, mode: "merge" });
      setMessage(els.notice, "导入完成：新增 " + result.result.added + " 条，跳过重复 " + result.result.skipped + " 条。");
      state.offset = 0; await load();
    } catch (err) { setMessage(els.error, err.message || "导入失败。"); }
    finally { els.importFile.value = ""; }
  });

  updateQuickTabs("open");
  load();
})();