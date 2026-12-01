import type { ServerEvent, Snapshot } from "./types"
import { completionReadToken, UnreadReadSync } from "./unreadReadSync"

export type UnreadContext = {
  project: string | null
  chat: boolean
  visible: boolean
  focused: boolean
  hydrated: boolean
}
export type CompletionScope = { completionEpoch: string; generation: number }
type Run = { id: string | null; digest: boolean; bad: boolean }
type Entry = { project: string; token?: string; read: boolean; unread: boolean; counted: boolean }

/** Local counts with completion-specific read acknowledgements, never project-wide clears. */
export class UnreadController {
  private counts: Record<string, number> = {}
  private readonly seen = new Set<string>()
  private readonly entries = new Map<string, Entry>()
  private readonly readTokens = new Set<string>()
  private readonly runs = new Map<string, Run>()
  private readonly boundaries = new Set<string>()
  private projects = new Set<string>()
  private context: UnreadContext = { project: null, chat: false, visible: false, focused: false, hydrated: false }
  private readonly listeners = new Set<() => void>()
  private readonly sync = new UnreadReadSync()

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.counts
  isRunning = (project: string) => this.runs.has(project)
  connect = () => this.sync.connect(this.acceptRead, () => [...this.readTokens])
  resume = () => this.sync.resume()
  private publish() { for (const listener of this.listeners) listener() }
  private isViewing(project: string) {
    const c = this.context
    return c.project === project && c.chat && c.visible && c.focused && c.hydrated
  }
  private updateCount(project: string, delta: number) {
    const next = Math.max(0, (this.counts[project] ?? 0) + delta)
    this.counts = { ...this.counts }
    if (next) this.counts[project] = next
    else delete this.counts[project]
    this.publish()
  }
  private clearEntry(entry: Entry) {
    if (!entry.unread) return
    entry.unread = false
    if (entry.counted) {
      entry.counted = false
      this.updateCount(entry.project, -1)
    }
  }
  private markRead(entry: Entry) {
    if (entry.read) return
    entry.read = true
    this.clearEntry(entry)
    if (entry.token) {
      this.readTokens.add(entry.token)
      this.sync.sendRead([entry.token])
    }
  }
  private acceptRead = (tokens: string[]) => {
    for (const token of tokens) this.readTokens.add(token)
    for (const entry of this.entries.values()) if (entry.token && this.readTokens.has(entry.token)) {
      entry.read = true
      this.clearEntry(entry)
    }
  }
  private async identify(key: string, entry: Entry) {
    try {
      const token = await completionReadToken(key)
      if (this.entries.get(key) !== entry) return // Removed project/session while digest was pending.
      entry.token = token
      if (entry.read || this.readTokens.has(token)) {
        entry.read = true
        this.readTokens.add(token)
        this.clearEntry(entry)
        if (entry.read) this.sync.sendRead([token])
      } else if (entry.unread) {
        // Publish only after the stable cross-page identity is known; otherwise
        // another page can acknowledge it between the count increment and token creation.
        entry.counted = true
        this.updateCount(entry.project, 1)
      }
    } catch (error) {
      // A digest failure keeps local behavior usable, but the entry is now
      // known locally and may be shown as unread without cross-page sync.
      if (this.entries.get(key) === entry && entry.unread && !entry.counted) {
        entry.counted = true
        this.updateCount(entry.project, 1)
      }
      console.warn("Cross-page read unavailable", error)
    }
  }
  setContext(context: UnreadContext) {
    this.context = context
    if (!context.project || !this.isViewing(context.project)) return
    for (const entry of this.entries.values()) if (entry.project === context.project) this.markRead(entry)
  }
  invalidateView() { this.context = { ...this.context, hydrated: false } }
  private clearProject(project: string) {
    for (const [key, entry] of this.entries) if (entry.project === project) this.entries.delete(key)
    if (project in this.counts) { this.counts = { ...this.counts }; delete this.counts[project]; this.publish() }
  }
  setProjects(projects: string[]) {
    for (const project of this.projects) if (!projects.includes(project)) {
      this.clearProject(project)
      this.runs.delete(project)
      this.boundaries.add(project)
    }
    this.projects = new Set(projects)
  }
  private sessionChanged(project: string) {
    this.clearProject(project)
    const run = this.runs.get(project)
    if (run?.id) this.seen.add(JSON.stringify([project, run.id]))
    this.runs.delete(project)
    this.boundaries.add(project)
    if (this.context.project === project) this.invalidateView()
  }
  /** First-connect identities can be acknowledged after viewing, but never create unread. */
  seedRecorded(project: string, runId: string, scope: CompletionScope) {
    if (!this.projects.has(project) || !runId) return
    this.recordEntry(project, runId, scope, false)
  }
  private recordEntry(project: string, runId: string, scope: CompletionScope | undefined, delivered: boolean) {
    const key = JSON.stringify([scope?.completionEpoch ?? "legacy", scope?.generation ?? 0, project, runId])
    const existing = this.entries.get(key)
    if (existing) {
      if (this.isViewing(project)) this.markRead(existing)
      if (delivered && !existing.read && !existing.unread) {
        existing.unread = true
        if (existing.token) { existing.counted = true; this.updateCount(project, 1) }
      }
      return
    }
    const read = this.isViewing(project)
    const entry: Entry = { project, read, unread: delivered && !read, counted: false }
    this.entries.set(key, entry)
    void this.identify(key, entry)
  }
  completeRecorded(project: string, runId: string, scope?: CompletionScope) {
    if (!this.projects.has(project) || !runId) return
    const seenKey = JSON.stringify([project, runId])
    if (this.seen.has(seenKey)) return
    this.seen.add(seenKey)
    if (this.runs.get(project)?.id === runId) this.runs.delete(project)
    this.recordEntry(project, runId, scope, true)
  }
  observe(event: ServerEvent) {
    if (event.type === "snapshot") {
      const snapshot = event as unknown as Snapshot
      this.setProjects(snapshot.projects)
      for (const [project, run] of this.runs) if (run.bad && run.id) this.seen.add(JSON.stringify([project, run.id]))
      this.runs.clear()
      for (const [project, state] of Object.entries(snapshot.active ?? {})) {
        if (this.projects.has(project) && state.busy && !state.suspended) this.runs.set(project, { id: null, digest: false, bad: false })
      }
      return
    }
    const project = event.project
    if (!project || !this.projects.has(project)) return
    if (event.type === "session_changed") { this.sessionChanged(project); return }
    if (event.type === "run_start") {
      this.runs.set(project, { id: event.runId || null, digest: Boolean(event.digest), bad: false })
      this.boundaries.delete(project)
      return
    }
    const run = this.runs.get(project)
    if (["aborted", "paused", "error"].includes(event.type)) {
      if (!event.runId || !run?.id || event.runId === run.id) this.runs.set(project, { id: run?.id ?? event.runId ?? null, digest: run?.digest ?? false, bad: true })
      return
    }
    if (event.type !== "run_end") return
    if (!event.runId) { this.runs.delete(project); return }
    if (this.boundaries.has(project) || (run?.id && run.id !== event.runId)
      || event.normal === false || run?.bad || Boolean(event.digest ?? run?.digest) || event.suspending) {
      this.seen.add(JSON.stringify([project, event.runId]))
      this.runs.delete(project)
      return
    }
    this.completeRecorded(project, event.runId)
  }
}
