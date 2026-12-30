/*! 待办板 todo-board · 数据模型与校验。
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

import { randomBytes } from "node:crypto";

export type TodoStatus = "todo" | "doing" | "done";
export type TodoPriority = "low" | "normal" | "high";
export type TodoRepeat = "none" | "daily" | "weekly" | "monthly";
export type TodoErrorCode = "invalid" | "not_found" | "limit";

export const STATUSES: readonly TodoStatus[] = ["todo", "doing", "done"];
export const PRIORITIES: readonly TodoPriority[] = ["low", "normal", "high"];
export const REPEATS: readonly TodoRepeat[] = ["none", "daily", "weekly", "monthly"];

export const MAX_TASKS = 5000;
export const MAX_TITLE = 200;
export const MAX_NOTES = 2000;
export const MAX_SHORT = 40;

export type TodoTask = {
  id: string;
  title: string;
  notes: string;
  project: string;
  assignee: string;
  status: TodoStatus;
  priority: TodoPriority;
  dueDate: string | null;
  dueTime: string | null;
  repeat: TodoRepeat;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type TodoData = {
  schemaVersion: 1;
  revision: number;
  tasks: TodoTask[];
};

export type TodoStorage = {
  load: () => Promise<unknown>;
  save: (data: TodoData) => Promise<void>;
};

export class TodoError extends Error {
  code: TodoErrorCode;
  details?: Record<string, unknown>;
  constructor(code: TodoErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "TodoError";
    this.code = code;
    this.details = details;
  }
}

export type TodoStats = {
  total: number;
  open: number;
  todo: number;
  doing: number;
  done: number;
  overdue: number;
  dueToday: number;
  dueNext7: number;
  noDueDate: number;
};

export type TodoSummary = {
  total: number;
  open: number;
  doing: number;
  done: number;
  overdue: number;
  dueToday: number;
  dueNext7: number;
  projects: string[];
  assignees: string[];
  tags: string[];
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function cleanString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return Array.from(value.replace(/\r\n?/g, "\n").trim()).slice(0, max).join("");
}

function cleanRequired(value: unknown, max: number, label: string): string {
  const text = cleanString(value, max);
  if (!text) throw new TodoError("invalid", `${label}不能为空。`);
  return text;
}

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year < 1970 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function cleanOptionalDate(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!isValidDate(value)) throw new TodoError("invalid", `${label}格式应为 YYYY-MM-DD。`);
  return value;
}

function cleanOptionalTime(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !TIME_RE.test(value)) throw new TodoError("invalid", "截止时间格式应为 HH:mm。");
  return value;
}

function cleanEnum<T extends string>(value: unknown, values: readonly T[], fallback: T, label: string): T {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !values.includes(value as T)) throw new TodoError("invalid", `${label}无效。`);
  return value as T;
}

function cleanTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,，]/) : null;
  if (!list) throw new TodoError("invalid", "标签格式无效。");
  const result: string[] = [];
  for (const raw of list) {
    const tag = cleanString(raw, 24);
    if (tag && !result.includes(tag)) result.push(tag);
    if (result.length >= 10) break;
  }
  return result;
}

function newId(): string {
  return "td_" + randomBytes(6).toString("hex");
}

function nowIso(now: number): string {
  return new Date(now).toISOString();
}

/** Local calendar date, not UTC, so 23:30 in China still counts as today. */
export function todayString(now = Date.now()): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dateToUtc(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function utcToDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function addDays(date: string, days: number): string {
  const d = dateToUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return utcToDate(d);
}

export function shiftDate(date: string, repeat: TodoRepeat): string {
  if (repeat === "daily") return addDays(date, 1);
  if (repeat === "weekly") return addDays(date, 7);
  if (repeat === "monthly") {
    const [y, m, day] = date.split("-").map(Number);
    const target = new Date(Date.UTC(y, m - 1, 1));
    target.setUTCMonth(target.getUTCMonth() + 1);
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, last));
    return utcToDate(target);
  }
  return date;
}

function compareDate(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function defaultData(): TodoData {
  return { schemaVersion: 1, revision: 0, tasks: [] };
}

function cleanTask(raw: any, fallbackNow: string): TodoTask | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  let title: string;
  try { title = cleanRequired(raw.title, MAX_TITLE, "标题"); } catch { return null; }
  const dueDate = raw.dueDate && isValidDate(raw.dueDate) ? raw.dueDate : null;
  const dueTime = typeof raw.dueTime === "string" && TIME_RE.test(raw.dueTime) ? raw.dueTime : null;
  let repeat: TodoRepeat = "none";
  if (REPEATS.includes(raw.repeat) && dueDate) repeat = raw.repeat;
  const status: TodoStatus = STATUSES.includes(raw.status) ? raw.status : "todo";
  const createdAt = typeof raw.createdAt === "string" && !Number.isNaN(Date.parse(raw.createdAt)) ? raw.createdAt : fallbackNow;
  const updatedAt = typeof raw.updatedAt === "string" && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : createdAt;
  const completedAt = typeof raw.completedAt === "string" && !Number.isNaN(Date.parse(raw.completedAt)) ? raw.completedAt : status === "done" ? updatedAt : null;
  return {
    id: typeof raw.id === "string" && /^td_[a-f0-9]{8,24}$/.test(raw.id) ? raw.id : newId(),
    title,
    notes: cleanString(raw.notes, MAX_NOTES),
    project: cleanString(raw.project, MAX_SHORT),
    assignee: cleanString(raw.assignee, MAX_SHORT),
    status,
    priority: PRIORITIES.includes(raw.priority) ? raw.priority : "normal",
    dueDate,
    dueTime,
    repeat,
    tags: cleanTags(raw.tags ?? []),
    createdAt,
    updatedAt,
    completedAt,
  };
}

export function normalizeTodoData(raw: unknown): TodoData {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return defaultData();
  const source = raw as any;
  const fallbackNow = nowIso(Date.now());
  const seen = new Set<string>();
  const tasks: TodoTask[] = [];
  for (const item of Array.isArray(source.tasks) ? source.tasks : []) {
    const task = cleanTask(item, fallbackNow);
    if (!task || seen.has(task.id)) continue;
    seen.add(task.id);
    tasks.push(task);
    if (tasks.length >= MAX_TASKS) break;
  }
  return { schemaVersion: 1, revision: Number.isSafeInteger(source.revision) && source.revision >= 0 ? source.revision : 0, tasks };
}

function dueState(task: TodoTask, today: string): { overdue: boolean; dueToday: boolean; dueNext7: boolean } {
  if (task.status === "done" || !task.dueDate) return { overdue: false, dueToday: false, dueNext7: false };
  const tomorrow = addDays(today, 1);
  const week = addDays(today, 7);
  return {
    overdue: compareDate(task.dueDate, today) < 0,
    dueToday: task.dueDate === today,
    dueNext7: compareDate(task.dueDate, today) >= 0 && compareDate(task.dueDate, week) < 0,
  };
}

export function taskView(task: TodoTask, today: string) {
  const flags = dueState(task, today);
  return { ...task, ...flags, isOpen: task.status !== "done" };
}

export function computeStats(tasks: TodoTask[], today: string): TodoStats {
  const stats: TodoStats = { total: tasks.length, open: 0, todo: 0, doing: 0, done: 0, overdue: 0, dueToday: 0, dueNext7: 0, noDueDate: 0 };
  for (const task of tasks) {
    if (task.status === "done") { stats.done++; continue; }
    stats.open++;
    if (task.status === "todo") stats.todo++;
    if (task.status === "doing") stats.doing++;
    if (!task.dueDate) { stats.noDueDate++; continue; }
    const flags = dueState(task, today);
    if (flags.overdue) stats.overdue++;
    if (flags.dueToday) stats.dueToday++;
    if (flags.dueNext7) stats.dueNext7++;
  }
  return stats;
}

export class TodoStore {
  private storage: TodoStorage;
  private data: TodoData | null = null;
  private loading: Promise<TodoData> | null = null;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(storage: TodoStorage) {
    this.storage = storage;
  }

  private async read(): Promise<TodoData> {
    if (this.data) return this.data;
    if (!this.loading) {
      this.loading = this.storage.load().then((raw) => {
        this.data = normalizeTodoData(raw);
        return this.data;
      }).finally(() => { this.loading = null; });
    }
    return this.loading;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.writes.then(fn, fn);
    this.writes = run.catch(() => {});
    return run;
  }

  private async mutate(fn: (data: TodoData) => void): Promise<TodoData> {
    return this.serial(async () => {
      const current = await this.read();
      const draft: TodoData = {
        schemaVersion: 1,
        revision: current.revision + 1,
        tasks: current.tasks.map((task) => ({ ...task, tags: [...task.tags] })),
      };
      fn(draft);
      await this.storage.save(draft);
      this.data = draft;
      return draft;
    });
  }

  async ensureLoaded(): Promise<void> {
    await this.read();
  }

  async list(options: { query?: string; project?: string; assignee?: string; status?: string; due?: string; tag?: string; limit?: number; offset?: number; today?: string } = {}) {
    const data = await this.read();
    const today = isValidDate(options.today) ? options.today : todayString();
    const status = options.status && ["all", "open", "todo", "doing", "done"].includes(options.status) ? options.status : "open";
    const dueFilter = options.due && ["all", "overdue", "today", "next7", "no_date"].includes(options.due) ? options.due : "all";
    const query = cleanString(options.query, 120).toLowerCase();
    const project = cleanString(options.project, MAX_SHORT);
    const assignee = cleanString(options.assignee, MAX_SHORT);
    const tag = cleanString(options.tag, 24);
    const limit = Number.isInteger(options.limit) ? Math.min(100, Math.max(1, options.limit!)) : 50;
    const offset = Number.isInteger(options.offset) ? Math.min(100000, Math.max(0, options.offset!)) : 0;

    let items = data.tasks.filter((task) => {
      if (status === "open" && task.status === "done") return false;
      if (status === "todo" && task.status !== "todo") return false;
      if (status === "doing" && task.status !== "doing") return false;
      if (status === "done" && task.status !== "done") return false;
      if (project && task.project !== project) return false;
      if (assignee && task.assignee !== assignee) return false;
      if (tag && !task.tags.includes(tag)) return false;
      if (dueFilter !== "all") {
        const flags = dueState(task, today);
        if (dueFilter === "overdue" && !flags.overdue) return false;
        if (dueFilter === "today" && !flags.dueToday) return false;
        if (dueFilter === "next7" && !flags.dueNext7) return false;
        if (dueFilter === "no_date" && task.dueDate) return false;
      }
      if (query) {
        const hay = [task.title, task.notes, task.project, task.assignee, ...task.tags].join("\n").toLowerCase();
        if (!query.split(/\s+/).every((word) => hay.includes(word))) return false;
      }
      return true;
    });

    const priorityRank: Record<TodoPriority, number> = { high: 0, normal: 1, low: 2 };
    const statusRank: Record<TodoStatus, number> = { doing: 0, todo: 1, done: 2 };
    items.sort((a, b) => {
      const sd = statusRank[a.status] - statusRank[b.status];
      if (sd) return sd;
      if (a.dueDate && b.dueDate) {
        const dd = compareDate(a.dueDate, b.dueDate);
        if (dd) return dd;
      } else if (a.dueDate !== b.dueDate) {
        return a.dueDate ? -1 : 1;
      }
      const pd = priorityRank[a.priority] - priorityRank[b.priority];
      if (pd) return pd;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    const total = items.length;
    const page = items.slice(offset, offset + limit).map((task) => taskView(task, today));
    const allOpen = data.tasks.filter((t) => t.status !== "done");
    const summary = {
      ...computeStats(data.tasks, today),
      projects: [...new Set(data.tasks.map((t) => t.project).filter(Boolean))].sort(),
      assignees: [...new Set(data.tasks.map((t) => t.assignee).filter(Boolean))].sort(),
      tags: [...new Set(data.tasks.flatMap((t) => t.tags))].sort(),
      today,
    };
    return { items: page, total, limit, offset, today, stats: computeStats(data.tasks, today), summary, projects: summary.projects, assignees: summary.assignees, tags: summary.tags, openCount: allOpen.length };
  }

  async get(id: string, today?: string) {
    const data = await this.read();
    const task = data.tasks.find((t) => t.id === id);
    if (!task) throw new TodoError("not_found", "没有找到这条待办。");
    return taskView(task, isValidDate(today) ? today : todayString());
  }

  async create(input: any, options: { now?: number; today?: string } = {}) {
    const now = options.now ?? Date.now();
    const stamp = nowIso(now);
    const title = cleanRequired(input?.title, MAX_TITLE, "标题");
    const dueDate = cleanOptionalDate(input?.dueDate, "截止日期");
    const dueTime = cleanOptionalTime(input?.dueTime);
    if (dueTime && !dueDate) throw new TodoError("invalid", "填写截止时间前需要先填截止日期。");
    const repeat = cleanEnum(input?.repeat, REPEATS, "none", "重复方式");
    if (repeat !== "none" && !dueDate) throw new TodoError("invalid", "重复任务需要填写截止日期。");
    const priority = cleanEnum(input?.priority, PRIORITIES, "normal", "优先级");
    const status = cleanEnum(input?.status, STATUSES, "todo", "状态");
    const task: TodoTask = {
      id: newId(), title,
      notes: cleanString(input?.notes, MAX_NOTES),
      project: cleanString(input?.project, MAX_SHORT),
      assignee: cleanString(input?.assignee, MAX_SHORT),
      status, priority, dueDate, dueTime, repeat,
      tags: cleanTags(input?.tags),
      createdAt: stamp, updatedAt: stamp,
      completedAt: status === "done" ? stamp : null,
    };
    const data = await this.mutate((draft) => {
      if (draft.tasks.length >= MAX_TASKS) throw new TodoError("limit", `待办板最多保存 ${MAX_TASKS} 条任务。`);
      draft.tasks.unshift(task);
    });
    return taskView(data.tasks[0], isValidDate(options.today) ? options.today : todayString(now));
  }

  async update(id: string, patch: any, options: { now?: number; today?: string } = {}) {
    if (typeof id !== "string" || !id.trim()) throw new TodoError("invalid", "缺少待办 id。");
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new TodoError("invalid", "修改内容格式无效。");
    const now = options.now ?? Date.now();
    const stamp = nowIso(now);
    const today = isValidDate(options.today) ? options.today : todayString(now);
    let nextTask: TodoTask | null = null;
    const data = await this.mutate((draft) => {
      const task = draft.tasks.find((t) => t.id === id);
      if (!task) throw new TodoError("not_found", "没有找到这条待办。");
      const wasDone = task.status === "done";
      if (patch.title !== undefined) task.title = cleanRequired(patch.title, MAX_TITLE, "标题");
      if (patch.notes !== undefined) task.notes = cleanString(patch.notes, MAX_NOTES);
      if (patch.project !== undefined) task.project = cleanString(patch.project, MAX_SHORT);
      if (patch.assignee !== undefined) task.assignee = cleanString(patch.assignee, MAX_SHORT);
      if (patch.priority !== undefined) task.priority = cleanEnum(patch.priority, PRIORITIES, task.priority, "优先级");
      if (patch.dueDate !== undefined) task.dueDate = cleanOptionalDate(patch.dueDate, "截止日期");
      if (patch.dueTime !== undefined) task.dueTime = cleanOptionalTime(patch.dueTime);
      if (patch.repeat !== undefined) task.repeat = cleanEnum(patch.repeat, REPEATS, task.repeat, "重复方式");
      if (patch.tags !== undefined) task.tags = cleanTags(patch.tags);
      if (patch.status !== undefined) task.status = cleanEnum(patch.status, STATUSES, task.status, "状态");
      if (task.dueTime && !task.dueDate) throw new TodoError("invalid", "填写截止时间前需要先填截止日期。");
      if (task.repeat !== "none" && !task.dueDate) throw new TodoError("invalid", "重复任务需要填写截止日期。");
      if (task.status === "done" && !wasDone) task.completedAt = stamp;
      if (task.status !== "done") task.completedAt = null;
      task.updatedAt = stamp;
      if (task.status === "done" && !wasDone && task.repeat !== "none" && task.dueDate) {
        let nextDate = task.dueDate;
        for (let i = 0; i < 400 && compareDate(nextDate, today) <= 0; i++) nextDate = shiftDate(nextDate, task.repeat);
        if (draft.tasks.length >= MAX_TASKS) throw new TodoError("limit", `待办板最多保存 ${MAX_TASKS} 条任务。`);
        nextTask = {
          ...task, id: newId(), status: "todo", dueDate: nextDate,
          createdAt: stamp, updatedAt: stamp, completedAt: null, tags: [...task.tags],
        };
        draft.tasks.unshift(nextTask);
      }
    });
    return { item: taskView(data.tasks.find((t) => t.id === id)!, today), nextTask: nextTask ? taskView(nextTask, today) : null };
  }

  async complete(id: string, options: { now?: number; today?: string } = {}) {
    return this.update(id, { status: "done" }, options);
  }

  async remove(id: string, confirm: boolean, options: { now?: number; today?: string } = {}) {
    if (confirm !== true) throw new TodoError("invalid", "删除待办前需要明确确认（confirm: true）。");
    if (typeof id !== "string" || !id.trim()) throw new TodoError("invalid", "缺少待办 id。");
    const data = await this.mutate((draft) => {
      const index = draft.tasks.findIndex((t) => t.id === id);
      if (index < 0) throw new TodoError("not_found", "没有找到这条待办。");
      draft.tasks.splice(index, 1);
    });
    return { removed: id, remaining: data.tasks.length };
  }

  async exportData() {
    const data = await this.read();
    return { format: "whalelife-todo-board", version: 1, exportedAt: new Date().toISOString(), tasks: data.tasks.map((task) => ({ ...task, tags: [...task.tags] })) };
  }

  async importData(raw: any, mode = "merge") {
    const list = Array.isArray(raw) ? raw : Array.isArray(raw?.tasks) ? raw.tasks : null;
    if (!list) throw new TodoError("invalid", "导入文件缺少待办列表。");
    if (list.length > MAX_TASKS) throw new TodoError("limit", `一次最多导入 ${MAX_TASKS} 条待办。`);
    const now = nowIso(Date.now());
    const incoming: TodoTask[] = [];
    for (const item of list) {
      const task = cleanTask(item, now);
      if (!task) throw new TodoError("invalid", "导入文件中存在无效的待办条目，整批未导入。");
      incoming.push(task);
    }
    if (mode === "replace" && incoming.length > MAX_TASKS) throw new TodoError("limit", `待办板最多保存 ${MAX_TASKS} 条任务。`);
    let added = 0, skipped = 0;
    const data = await this.mutate((draft) => {
      if (mode === "replace") {
        draft.tasks = incoming.slice(0, MAX_TASKS);
        added = draft.tasks.length;
        return;
      }
      const existingIds = new Set(draft.tasks.map((t) => t.id));
      for (const task of incoming) {
        if (draft.tasks.length >= MAX_TASKS) throw new TodoError("limit", `待办板最多保存 ${MAX_TASKS} 条任务。`);
        if (existingIds.has(task.id)) { skipped++; continue; }
        draft.tasks.push({ ...task, tags: [...task.tags] });
        existingIds.add(task.id);
        added++;
      }
    });
    return { added, skipped, total: data.tasks.length };
  }
}