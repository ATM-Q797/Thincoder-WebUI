/**
 * store/session-prefs.mjs — 按 (项目, 槽位) 的会话级偏好（WebUI 层特性，不写内核 config / 槽文件）
 *
 * 存 ~/.thincoder-webui/session-prefs.json：
 *   { "<项目 realpath>": { mode: "suggest" | "auto-edit" | "full-auto", "<槽位号>": { model: { provider, model } | null, draft: string } } }
 *
 * 两个关注点都按 (项目, 槽位) 键控，故合并一处原子写（同 store/mcp-prefs.mjs 的 tmp→rename 模式）：
 *   ① model —— 「用户明确给该会话切过模型」的意图标记。内核槽文件虽也记 activeProvider/activeModel
 *      （setSlotPrefs / saveSession 都会写），但那无法区分「用户主动切」与「运行时漂移的旧值」（新会话
 *      未发消息前 saveSession 会把上个会话遗留的 provider 写进新槽）。本标记只在用户经 WebUI 切模型时
 *      置位，是恢复时「尊重槽位模型」与「对齐 defaultModel」二选一的唯一意图单源。
 *   ② draft —— 输入框未发送草稿。按 (项目, 槽位) 持久化：切项目 / 切会话 / 新会话 / 关页面前落盘，
 *      回到该 (项目, 槽位) 时恢复。空串 = 无草稿（删除该键）。
 *   ③ mode —— 审批模式按项目持久化；槽位切换不改变项目安全策略。
 *
 * 注意：内核与终端 TUI 不感知本文件。
 */

import { readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { dataDir } from "../lib/auth.mjs"

const prefsPath = join(dataDir, "session-prefs.json")

function load() {
  try {
    const raw = JSON.parse(readFileSync(prefsPath, "utf8"))
    return raw && typeof raw === "object" ? raw : {}
  } catch {
    return {}
  }
}

function save(data) {
  mkdirSync(dataDir, { recursive: true })
  // 原子替换（同 mcp-prefs.mjs：Windows 下不直接 rename 覆盖已存在目标，会 EPERM）
  const tmp = prefsPath + ".tmp"
  writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8")
  try { unlinkSync(prefsPath) } catch { /* 不存在就算了 */ }
  renameSync(tmp, prefsPath)
}

const keyOf = (project, slot) => String(slot)
const MODES = new Set(["suggest", "auto-edit", "full-auto"])

function entryOf(data, project, slot) {
  return data[project]?.[keyOf(project, slot)] ?? null
}

// ---- ① 项目审批模式 ----

export function getMode(project) {
  const mode = project ? load()[project]?.mode : null
  return MODES.has(mode) ? mode : null
}

export function setMode(project, mode) {
  if (!project || !MODES.has(mode)) return
  const data = load()
  const proj = (data[project] ??= {})
  proj.mode = mode
  save(data)
}

// ---- ② 模型意图标记 ----

/** 该 (项目, 槽位) 是否「用户明确切过模型」；返回 { provider, model } 或 null */
export function getModel(project, slot) {
  if (!project) return null
  const m = entryOf(load(), project, slot)?.model
  if (m && typeof m.provider === "string" && m.provider) return { provider: m.provider, model: typeof m.model === "string" ? m.model : null }
  return null
}

/** 记录「用户给该 (项目, 槽位) 切过模型」；provider 缺则视为清除（回 defaultModel） */
export function setModel(project, slot, provider, model = null) {
  if (!project) return
  const data = load()
  const proj = (data[project] ??= {})
  const e = (proj[keyOf(project, slot)] ??= {})
  if (provider) e.model = { provider, model: model ?? null }
  else delete e.model
  // 该槽位已无任何字段则摘除，避免空壳累积
  if (!("model" in e) && !("draft" in e)) delete proj[keyOf(project, slot)]
  if (Object.keys(proj).length === 0) delete data[project]
  save(data)
}

// ---- ③ 输入框草稿 ----

/** 取该 (项目, 槽位) 的草稿文本；无记录返回 "" */
export function getDraft(project, slot) {
  if (!project) return ""
  const d = entryOf(load(), project, slot)?.draft
  return typeof d === "string" ? d : ""
}

/** 保存草稿；空串 = 清除（删除该键，不保留空记录） */
export function setDraft(project, slot, text) {
  if (!project) return
  const data = load()
  const proj = (data[project] ??= {})
  if (typeof text === "string" && text) {
    proj[keyOf(project, slot)] ??= {}
    proj[keyOf(project, slot)].draft = text
  } else {
    if (proj[keyOf(project, slot)]) {
      delete proj[keyOf(project, slot)].draft
      if (!("model" in (proj[keyOf(project, slot)] ?? {}))) delete proj[keyOf(project, slot)]
    }
  }
  if (Object.keys(proj).length === 0) delete data[project]
  save(data)
}

/** 删除某槽位的模型标记 + 草稿（会话归档删除时用；纯键摘除，不影响其他槽位） */
export function dropSlot(project, slot) {
  if (!project) return
  const data = load()
  const proj = data[project]
  if (!proj) return
  const k = keyOf(project, slot)
  if (!(k in proj)) return
  delete proj[k]
  if (Object.keys(proj).length === 0) delete data[project]
  save(data)
}

/** 项目从白名单移除时清理其全部会话偏好 */
export function dropProject(project) {
  if (!project) return
  const data = load()
  if (!(project in data)) return
  delete data[project]
  save(data)
}
