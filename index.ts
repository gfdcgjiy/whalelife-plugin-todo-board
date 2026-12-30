/*! 待办板 todo-board · 入口。
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */

import type { Context } from "whalelife";
import { TodoStore, type TodoStorage } from "./lib/model.ts";
import { registerTools } from "./lib/tools.ts";
import { registerWeb } from "./lib/web.ts";

export async function apply(ctx: Context): Promise<void> {
  const storage: TodoStorage = {
    load: () => ctx.config.read<unknown>("todos.json").catch(() => ({})),
    save: (data) => ctx.config.save("todos.json", data),
  };
  const store = new TodoStore(storage);
  registerTools(ctx, store);
  registerWeb(ctx, store);
  ctx.logger.info("待办板已启用", { storage: "data/todos.json" });
}