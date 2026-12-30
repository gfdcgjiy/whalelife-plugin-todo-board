/*! 待办板 todo-board · 控制台页面与本地 API。
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

import { readFileSync } from "node:fs";
import type { Context } from "whalelife";
import { TodoError, type TodoStore } from "./model.ts";

const BASE = "/plugins/todo-board/";
const MAX_BODY = 64 * 1024;
const MAX_IMPORT_BODY = 32 * 1024 * 1024;

const assets = new Map<string, string>();
function asset(name: string): string {
  let content = assets.get(name);
  if (content === undefined) {
    content = readFileSync(new URL(`../ui/${name}`, import.meta.url), "utf8");
    assets.set(name, content);
  }
  return content;
}

function sendJson(res: any, status: number, body: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function sendText(res: any, status: number, type: string, body: string): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readBody(req: any, limit: number): Promise<Buffer> {
  const declared = Number(req.headers?.["content-length"] ?? 0);
  if (Number.isFinite(declared) && declared > limit) throw new HttpError(413, "请求内容过大。");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new HttpError(413, "请求内容过大。");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: any, limit = MAX_BODY): Promise<any> {
  const raw = await readBody(req, limit);
  const text = raw.toString("utf8").trim();
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, "请求不是有效的 JSON。"); }
}

function fail(res: any, error: unknown): void {
  if (res.writableEnded) return;
  if (error instanceof HttpError) {
    sendJson(res, error.status, { ok: false, error: "invalid", message: error.message });
    return;
  }
  if (error instanceof TodoError) {
    const status = error.code === "not_found" ? 404 : error.code === "limit" ? 413 : 400;
    sendJson(res, status, { ok: false, error: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) });
    return;
  }
  if ((error as any)?.name === "AbortError" || (error as any)?.name === "WebClientDisconnectedError") return;
  sendJson(res, 500, { ok: false, error: "internal", message: "操作失败，请稍后重试。" });
}

const PATCH_FIELDS = ["title", "notes", "project", "assignee", "status", "priority", "dueDate", "dueTime", "repeat", "tags"];

export function registerWeb(ctx: Context, store: TodoStore): void {
  ctx.web.page(BASE, async (_req, res) => {
    try { sendText(res, 200, "text/html; charset=utf-8", asset("index.html")); }
    catch (error) {
      ctx.logger.warn("待办板页面加载失败", { error: error instanceof Error ? error.message : String(error) });
      sendText(res, 500, "text/plain; charset=utf-8", "待办板页面加载失败，请稍后重试。");
    }
  }, { title: "待办板", navigation: true });

  ctx.web.page(BASE + "app.js", async (_req, res) => {
    try { sendText(res, 200, "text/javascript; charset=utf-8", asset("app.js")); }
    catch { sendText(res, 500, "text/plain; charset=utf-8", "脚本加载失败。"); }
  });

  ctx.web.page(BASE + "app.css", async (_req, res) => {
    try { sendText(res, 200, "text/css; charset=utf-8", asset("app.css")); }
    catch { sendText(res, 500, "text/plain; charset=utf-8", "样式加载失败。"); }
  });

  ctx.web.api(BASE + "api/list", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req);
      const result = await store.list({
        query: body?.query, project: body?.project, assignee: body?.assignee,
        status: body?.status, due: body?.due, tag: body?.tag,
        limit: body?.limit, offset: body?.offset, today: body?.today,
      });
      sendJson(res, 200, { ok: true, ...result });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/get", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req, 8 * 1024);
      const item = await store.get(body?.id, body?.today);
      sendJson(res, 200, { ok: true, item });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/save", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req);
      if (body && typeof body.id === "string" && body.id.trim()) {
        const patch: Record<string, unknown> = {};
        for (const field of PATCH_FIELDS) if (body[field] !== undefined) patch[field] = body[field];
        const result = await store.update(body.id, patch, { now: Date.now() });
        sendJson(res, 200, { ok: true, item: result.item, nextTask: result.nextTask });
        return;
      }
      const item = await store.create(body ?? {}, { now: Date.now() });
      sendJson(res, 200, { ok: true, item });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/complete", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req, 8 * 1024);
      if (typeof body?.id !== "string" || !body.id.trim()) throw new HttpError(400, "缺少待办 id。");
      const result = await store.complete(body.id, { now: Date.now() });
      sendJson(res, 200, { ok: true, item: result.item, nextTask: result.nextTask });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/delete", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req, 8 * 1024);
      if (typeof body?.id !== "string" || !body.id.trim()) throw new HttpError(400, "缺少要删除的待办 id。");
      const result = await store.remove(body.id, body.confirm === true, { now: Date.now() });
      sendJson(res, 200, { ok: true, removed: result.removed, remaining: result.remaining });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/export", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const data = await store.exportData();
      sendJson(res, 200, { ok: true, ...data });
    } catch (error) { fail(res, error); }
  });

  ctx.web.api(BASE + "api/import", async (req, res) => {
    try {
      if (req.method !== "POST") throw new HttpError(405, "请求方法不支持。");
      const body = await readJson(req, MAX_IMPORT_BODY);
      const data = body?.data && typeof body.data === "object" ? body.data : body;
      const mode = body?.mode === "replace" ? "replace" : "merge";
      const result = await store.importData(data, mode);
      sendJson(res, 200, { ok: true, result });
    } catch (error) { fail(res, error); }
  });
}