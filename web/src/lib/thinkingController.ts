import type { ThinkingInfo } from "./types"

export type ThinkingAction = "auto" | "on" | "off" | "effort"
export interface ThinkingSnapshot {
  info: ThinkingInfo | null
  status: "loading" | "ready" | "error"
  error: string | null
  writing: boolean
  menu: boolean
}
export function validThinking(value: unknown): value is ThinkingInfo {
  if (!value || typeof value !== "object") return false
  const v = value as ThinkingInfo
  return typeof v.supported === "boolean" && typeof v.autoThink === "boolean"
    && (v.provider === null || typeof v.provider === "string")
    && (v.model === null || typeof v.model === "string")
    && Array.isArray(v.levels) && v.levels.every((x) => typeof x === "string")
    && (v.supported ? typeof v.state === "string" && ["on", "off", ...v.levels].includes(v.state) : v.state === null)
}

/** 可注入 API 的控制器；上下文代数屏蔽项目/模型切换后的过期回包。 */
export class ThinkingController {
  snapshot: ThinkingSnapshot = { info: null, status: "loading", error: null, writing: false, menu: false }
  private epoch = 0
  private readId = 0
  private key = ""
  private project: string | null = null
  constructor(private ports: {
    get: (project: string) => Promise<ThinkingInfo>
    set: (project: string, action: ThinkingAction, level?: string) => Promise<{ ok: boolean; after: ThinkingInfo }>
    changed: () => void
    feedback: (message: string, error?: boolean) => void
  }) {}
  context(project: string | null, key: string) {
    if (this.key === key && this.project === project) return
    this.key = key
    this.project = project
    this.epoch++
    this.readId++
    this.snapshot = { info: null, status: "loading", error: null, writing: false, menu: false }
  }
  private update(patch: Partial<ThinkingSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    this.ports.changed()
  }
  menu(open: boolean) { this.update({ menu: open }) }
  async refresh() {
    const project = this.project
    const epoch = this.epoch
    const id = ++this.readId
    this.update({ status: "loading", info: null, error: null })
    if (!project) return
    try {
      const info = await this.ports.get(project)
      if (epoch !== this.epoch || id !== this.readId) return
      if (!validThinking(info)) throw new Error("思考状态响应无效")
      this.update({ info, status: "ready" })
    } catch (e) {
      if (epoch !== this.epoch || id !== this.readId) return
      this.update({ status: "error", error: e instanceof Error ? e.message : String(e) })
    }
  }
  async apply(action: ThinkingAction | "open", level?: string): Promise<boolean> {
    const { info, status, writing, error } = this.snapshot
    const reject = (message: string) => { this.ports.feedback(message, true); return false }
    if (writing) return reject("正在设置思考程度，请稍候")
    if (status === "loading") return reject("思考状态加载中，请稍候")
    if (status === "error") return reject(`思考状态获取失败：${error}；请重试刷新`)
    if (!info?.supported) return reject(`当前模型不支持思考设置（可用等级：${info?.levels.join("/") || "无"}）`)
    if (action === "open") { this.menu(true); return true }
    if (action === "effort" && !info.levels.includes(level ?? "")) return reject(`不支持该等级；可用：${info.levels.join("/") || "无"}`)
    const project = this.project
    if (!project) return reject("请先选择项目")
    const epoch = this.epoch
    ++this.readId // 作废在途读取，不能覆盖写入结果
    this.update({ writing: true })
    try {
      const r = await this.ports.set(project, action, level)
      if (epoch !== this.epoch) return false
      if (r.ok !== true || !validThinking(r.after) || !r.after.supported
        || r.after.provider !== info.provider || r.after.model !== info.model) throw new Error("思考设置未返回有效成功状态")
      this.update({ info: r.after, status: "ready", error: null })
      this.ports.feedback(`think: ${r.after.autoThink ? "auto" : r.after.state}${info.autoThink && !r.after.autoThink ? "（已退出 Auto）" : ""}`)
      return true
    } catch (e) {
      if (epoch !== this.epoch) return false
      this.ports.feedback(`设置思考程度失败：${e instanceof Error ? e.message : String(e)}`, true)
      await this.refresh() // 内核可能已退出 Auto；失败后必须回读真实状态
      return false
    } finally {
      if (epoch === this.epoch) this.update({ writing: false })
    }
  }
}
