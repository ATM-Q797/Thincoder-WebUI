/**
 * history-shape.mjs — 内核 `agent.history` 形态的唯一判定点。
 *
 * core 0.10.x：扁平消息数组 `[{ role, content, ... }]`。
 * core 0.11.x：回合数组 `[{ messages: [...] }]`（`session-lifecycle.applySession` 的机读线形态）。
 *
 * 读面统一展平；写面（fast-mode 的提醒注入/摘除）按形态分支。
 * 任何按 `agent.history` 逐条读 `role` 的代码都必须先经过这里，避免下一次内核改形态时漏一处。
 */

export function historyShape(history, empty = "flat") {
  if (!Array.isArray(history)) return "invalid"
  if (!history.length) return empty
  return history.some((turn) => turn && Array.isArray(turn.messages)) ? "turns" : "flat"
}

export function flattenHistory(history) {
  if (!Array.isArray(history)) return []
  return history.flatMap((turn) => (turn && Array.isArray(turn.messages) ? turn.messages : [turn]))
}
