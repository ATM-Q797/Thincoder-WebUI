export type RequestIdentity = { project: string; reqType: "approval" | "question"; reqId: string }
export type CompletionIdentity = { project: string; runId: string }
export const notificationKey = (r: RequestIdentity) => JSON.stringify([r.project, r.reqType, r.reqId])
export const completionKey = (target: CompletionIdentity) => JSON.stringify([target.project, target.runId])
export const NOTIFICATION_PREF = "tcw-desktop-notifications"
const SEEN_KEY = "tcw-notification-seen"
const COMPLETED_KEY = "tcw-notification-completed"
export interface NotificationHandle {
  onclick: ((event: Event) => void) | null
  onerror: ((event: Event) => void) | null
  close(): void
}
export interface NotificationPorts {
  supported(): boolean
  isViewing(): boolean
  permission(): NotificationPermission
  requestPermission(): Promise<NotificationPermission>
  read(local: boolean, key: string): string | null
  write(local: boolean, key: string, value: string): void
  create(title: string, body: string): NotificationHandle
  focus(): void
}
export type NotificationState = { enabled: boolean; busy: boolean; message: string }

export class NotificationController {
  state: NotificationState = { enabled: false, busy: false, message: "系统桌面通知已关闭" }
  private seen = new Set<string>()
  private completed = new Set<string>()
  private initialized = false
  private pending: RequestIdentity[] = []
  private projects: string[] = []
  private requestHandles = new Map<string, NotificationHandle>()
  private completionHandles = new Map<string, NotificationHandle>()
  private listeners = new Set<() => void>()
  private generation = 0
  private storageWarning = ""
  private stoppedReason = ""
  onOpen: (request: RequestIdentity | null) => void = () => {}
  onComplete: (target: CompletionIdentity | null) => void = () => {}

  constructor(private ports: NotificationPorts) {
    try {
      const saved: unknown = JSON.parse(ports.read(false, SEEN_KEY) ?? "[]")
      if (Array.isArray(saved)) this.seen = new Set(saved.filter((x): x is string => typeof x === "string"))
      const completed: unknown = JSON.parse(ports.read(false, COMPLETED_KEY) ?? "[]")
      if (Array.isArray(completed)) this.completed = new Set(completed.filter((x): x is string => typeof x === "string"))
    } catch { this.storageWarning = "；刷新去重存储不可用，仅当前页面去重" }
    this.refresh()
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private publish(patch: Partial<NotificationState>) {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
  private closeAll() {
    for (const handles of [this.requestHandles, this.completionHandles]) {
      for (const handle of handles.values()) { try { handle.close() } catch { /* 尽力关闭 */ } }
      handles.clear()
    }
  }
  private fail(message: string) {
    this.generation++
    this.closeAll()
    try { this.ports.write(true, NOTIFICATION_PREF, "off") }
    catch { message += "；无法保存关闭选择，本页面保持停用" }
    this.stoppedReason = message
    this.publish({ enabled: false, busy: false, message })
  }
  syncPreference = () => {
    this.generation++
    this.publish({ busy: false })
    // 明确的跨标签选择取消旧授权；本页故障锁须由本页主动开启解除。
    this.refresh()
  }
  refresh = () => {
    if (this.stoppedReason) {
      this.publish({ enabled: false, message: this.stoppedReason + this.storageWarning })
      return
    }
    let enabled = false
    try { enabled = this.ports.read(true, NOTIFICATION_PREF) === "on" }
    catch { this.fail("浏览器存储不可用，无法记住通知选择"); return }
    if (!this.ports.supported()) { this.fail("当前浏览器或非安全连接不支持系统桌面通知"); return }
    if (enabled && this.ports.permission() !== "granted") { this.fail("通知权限未授权或已撤销，请在浏览器设置中允许后重新开启"); return }
    if (!enabled) this.closeAll()
    this.publish({ enabled, message: (enabled ? "已允许尝试发送；浏览器和系统可能阻止展示" : "系统桌面通知已关闭") + this.storageWarning })
  }
  async setEnabled(enabled: boolean) {
    const generation = ++this.generation
    if (!enabled) { this.fail("系统桌面通知已关闭"); return }
    if (!this.ports.supported()) { this.fail("当前浏览器或非安全连接不支持系统桌面通知"); return }
    this.publish({ busy: true })
    try {
      const permission = this.ports.permission() === "granted" ? "granted" : await this.ports.requestPermission()
      if (generation !== this.generation) return
      if (permission !== "granted") { this.fail("通知权限未获准，请在浏览器设置中允许后重新开启"); return }
      this.ports.write(true, NOTIFICATION_PREF, "on")
      this.stoppedReason = ""
      this.publish({ enabled: true, busy: false, message: "已允许尝试发送；浏览器和系统可能阻止展示" + this.storageWarning })
    } catch { if (generation === this.generation) this.fail("无法开启通知：权限请求或浏览器存储失败") }
  }
  update(pending: RequestIdentity[], projects: string[], ready: boolean) {
    this.pending = pending
    this.projects = projects
    const active = new Set(pending.filter(r => projects.includes(r.project)).map(notificationKey))
    for (const [key, handle] of this.requestHandles) {
      if (!active.has(key)) { try { handle.close() } catch { /* 尽力关闭 */ }; this.requestHandles.delete(key) }
    }
    for (const [key, handle] of this.completionHandles) {
      const target = this.completionTargetFromKey(key)
      if (!target || !projects.includes(target.project)) { try { handle.close() } catch { /* 尽力关闭 */ }; this.completionHandles.delete(key) }
    }
    if (!ready) return
    const fresh = pending.filter(r => {
      const key = notificationKey(r)
      if (this.seen.has(key)) return false
      this.seen.add(key)
      return true
    })
    try { this.ports.write(false, SEEN_KEY, JSON.stringify([...this.seen])) }
    catch { this.storageWarning = "；刷新去重存储不可用，仅当前页面去重" }
    const notify = this.initialized
    this.initialized = true
    this.refresh()
    if (notify && this.state.enabled) for (const request of fresh) {
      if (projects.includes(request.project) && this.state.enabled) this.send(request)
    }
  }
  private send(request: RequestIdentity) {
    if (this.ports.isViewing()) return
    if (this.ports.permission() !== "granted") { this.fail("通知权限已撤销，请重新开启"); return }
    try {
      const handle = this.ports.create(request.project.split(/[\\/]/).filter(Boolean).pop() ?? "项目", request.reqType === "approval" ? "需要审批" : "有问题待回答")
      this.requestHandles.set(notificationKey(request), handle)
      handle.onerror = () => this.fail("系统桌面通知发送失败，已关闭；网页弹窗仍可使用")
      handle.onclick = () => {
        try { this.ports.focus() } catch { /* 系统可能拒绝聚焦 */ }
        try { handle.close() } catch { /* 尽力关闭 */ }
        const current = this.pending.find(r => notificationKey(r) === notificationKey(request))
        this.onOpen(current && this.projects.includes(current.project) ? current : null)
      }
    } catch { this.fail("系统桌面通知创建失败，已关闭；网页弹窗仍可使用") }
  }
  complete(project: string, userText: string, runId: string, digest = false, normal = true) {
    const key = JSON.stringify([project, runId])
    if (!normal || digest || !project || !runId || this.completed.has(key)) return
    this.completed.add(key)
    try { this.ports.write(false, COMPLETED_KEY, JSON.stringify([...this.completed])) }
    catch { this.storageWarning = "；完成通知去重存储不可用，仅当前页面去重" }
    this.refresh()
    if (!this.state.enabled || this.ports.isViewing() || this.ports.permission() !== "granted") return
    const projectName = project.split(/[\\/]/).filter(Boolean).pop() ?? "项目"
    const summary = Array.from(userText.replace(/\s+/g, " ").trim()).slice(0, 80).join("")
    try {
      const target = { project, runId }
      const handle = this.ports.create(`${projectName} · 对话已完成`, summary ? `对话已完成：${summary}` : "对话已完成")
      this.completionHandles.set(completionKey(target), handle)
      handle.onerror = () => this.fail("系统桌面通知发送失败，已关闭；网页弹窗仍可使用")
      handle.onclick = () => {
        try { this.ports.focus() } catch { /* 系统可能拒绝聚焦 */ }
        const key = completionKey(target)
        const valid = this.completionHandles.get(key) === handle && this.projects.includes(target.project)
        try { handle.close() } catch { /* 尽力关闭 */ }
        this.completionHandles.delete(key)
        this.onComplete(valid ? target : null)
      }
    } catch { this.fail("系统桌面通知创建失败，已关闭；网页弹窗仍可使用") }
  }
  private completionTargetFromKey(key: string): CompletionIdentity | null {
    try {
      const value: unknown = JSON.parse(key)
      if (Array.isArray(value) && typeof value[0] === "string" && typeof value[1] === "string") return { project: value[0], runId: value[1] }
    } catch { /* malformed internal key */ }
    return null
  }
  dispose() { this.generation++; this.closeAll() }
}
