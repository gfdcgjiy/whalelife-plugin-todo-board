# 待办板 todo-board

把要做的事、项目、负责人、截止日期和重复任务放在一个本地待办板里。聊天里可以记待办、改期、标记进行中/完成和查看逾期；数据只存在本插件的 `data/todos.json`，不写作息日程，也不写核心记忆。

## 功能

- 待办字段：标题、备注、项目/分类、负责人、状态（todo / doing / done）、优先级（low / normal / high）、截止日期 `YYYY-MM-DD`、截止时间 `HH:mm`、重复方式（none / daily / weekly / monthly）、标签（最多 10 个）。
- 重复任务完成后按原截止日期顺延，并把错过周期补到下一次不早于今天的日期；重复完成同一条不会重复生成下一次。
- 筛选：关键词、项目、负责人、标签、状态、截止（逾期 / 今天 / 未来 7 天 / 无日期），支持分页和快捷标签。
- 概览统计：未完成、进行中、今天到期、已逾期、已完成；返回项目、负责人、标签列表。
- JSON 导入导出：`merge` 按 id 去重，`replace` 整批替换；导入先整批校验，错误不会留下半截数据。
- 网页控制台：响应式布局，列表和表单均通过 `textContent` 渲染，用户内容不会当作 HTML 执行。

## 模型工具

| 工具 | 作用 |
| --- | --- |
| `todo_add` | 新建待办/工单 |
| `todo_list` | 筛选、统计、查看逾期与到期 |
| `todo_update` | 修改字段或状态（设为 done 等同完成） |
| `todo_complete` | 标记完成，返回自动生成的下一次任务 |
| `todo_remove` | 永久删除（`danger: ask`，必须 `confirm:true`） |

## 网页接口

页面：`/plugins/todo-board/`。所有 API 仅接受 `POST` JSON：

- `/api/list`、`/api/get`、`/api/save`（带 `id` 为更新，否则新建）、`/api/complete`、`/api/delete`（需 `confirm:true`）
- `/api/export`、`/api/import`（`{data, mode:"merge"|"replace"}`）

## 测试

```text
node --test tests/model.test.ts
```

覆盖：字段校验与 XSS 原样文本、筛选/排序/统计/分页、日期状态、重复任务顺延与月末夹紧、重复完成幂等、删除确认、存储失败回滚、并发串行落盘、导入导出与整批校验、损坏数据归一化。

## 说明与边界

- 只通过 WhaleLife 公开插件接口 `ctx.tools` / `ctx.web` / `ctx.config` 工作，不读写其他插件数据或核心记忆。
- 不做后台推送提醒；到期信息由 `todo_list` 的 `due=overdue|today|next7` 和网页概览给出，由对话按需查询。
- 单文件保存上限 5000 条任务；导入大小上限 32MB。