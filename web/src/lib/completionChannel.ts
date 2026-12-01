export type CompletionRecord = { project: string; runId: string; generation: number; completionEpoch: string; sequence: number; ts: number; userTextPreview: string }
export type CompletionState = { epoch: string; cursor: string; reset: boolean; generations: Record<string, number>; records: CompletionRecord[]; readCandidates?: CompletionRecord[] }
/** Page-owned cursor: live delivery never skips a gap in the HTTP replay cursor. */
export class CompletionChannel {
  cursor: string | null = null
  private epoch: string | null = null
  private generations: Record<string, number> = {}
  private seen = new Set<string>()
  private pending: CompletionRecord[] = []
  constructor(private complete: (r: CompletionRecord) => void, private boundary: (project: string) => void,
    private seed: (r: CompletionRecord) => void = () => {}) {}
  private syncGeneration(project: string, generation: number) {
    const old = this.generations[project]
    if (old !== undefined && generation < old) return false
    if (old !== undefined && generation > old) this.boundary(project)
    this.generations[project] = generation
    return true
  }
  live(record: CompletionRecord) {
    if (!this.epoch) { this.pending.push(record); return }
    if (record.completionEpoch !== this.epoch || !this.syncGeneration(record.project, record.generation)) return
    const key = JSON.stringify([record.project, record.runId])
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.complete(record)
  }
  session(project: string, epoch: unknown, generation: unknown) {
    if (epoch === this.epoch && typeof generation === 'number') this.syncGeneration(project, generation)
  }
  accept(state: CompletionState, initialOnly = false) {
    if (initialOnly && this.cursor) return
    if (!state || typeof state.epoch !== 'string' || typeof state.cursor !== 'string') return
    const changedEpoch = this.epoch !== null && this.epoch !== state.epoch
    if (changedEpoch) {
      for (const project of Object.keys(this.generations)) this.boundary(project)
      this.generations = {}
      this.pending = []
    }
    this.epoch = state.epoch
    for (const [project, generation] of Object.entries(state.generations)) this.syncGeneration(project, generation)
    this.cursor = state.cursor
    if (state.reset) for (const record of state.readCandidates ?? []) {
      if (record.completionEpoch === this.epoch && record.generation === this.generations[record.project]) this.seed(record)
    }
    if (!state.reset && !changedEpoch) for (const record of state.records) this.live(record)
    const pending = this.pending.splice(0)
    for (const record of pending) this.live(record)
  }
}
/** Short finite requests keep completion recovery independent of a stalled SSE stream. */
export function startCompletionPolling(channel: CompletionChannel, request: (cursor: string | null, signal: AbortSignal) => Promise<CompletionState>, report: (error: unknown) => void) {
  let stopped = false, active = false
  let controller: AbortController | null = null
  const poll = async () => {
    if (stopped || active) return
    active = true
    controller = new AbortController()
    const timeout = window.setTimeout(() => controller?.abort(), 10000)
    const cursor = channel.cursor
    try { const state = await request(cursor, controller.signal); if (!stopped) channel.accept(state, cursor === null) }
    catch (error) { if (!stopped) report(error) }
    finally { window.clearTimeout(timeout); active = false; controller = null }
  }
  const timer = window.setInterval(() => { void poll() }, 5000)
  const resume = () => { void poll() }
  window.addEventListener('focus', resume)
  document.addEventListener('visibilitychange', resume)
  void poll()
  return { poll, dispose() { stopped = true; controller?.abort(); window.clearInterval(timer); window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume) } }
}
