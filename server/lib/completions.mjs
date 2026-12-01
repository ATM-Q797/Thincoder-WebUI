import { randomUUID } from 'node:crypto'
export const COMPLETION_LIMIT = 512
export const COMPLETION_TTL = 30 * 60 * 1000
export function createCompletionLog({ now = Date.now, epoch = randomUUID(), limit = COMPLETION_LIMIT, ttl = COMPLETION_TTL } = {}) {
  let sequence = 0, floor = 0, records = []
  const generations = new Map()
  const generation = project => generations.get(project) ?? 0
  const prune = () => {
    while (records.length && (records.length > limit || records[0].ts < now() - ttl)) floor = Math.max(floor, records.shift().sequence)
  }
  const cursor = () => `${epoch}:${sequence}`
  function observe(event) {
    const project = event.project
    if (!project) return event
    if (event.type === 'session_changed') {
      generations.set(project, generation(project) + 1)
      records = records.filter(r => r.project !== project)
    }
    const enriched = { ...event, completionEpoch: epoch, generation: generation(project) }
    if (event.type === 'run_end' && event.normal === true && event.runId && !event.digest && !event.suspending) {
      const record = { project, runId: event.runId, generation: generation(project), completionEpoch: epoch, sequence: ++sequence, ts: now(), userTextPreview: Array.from(String(event.userTextPreview ?? '').replace(/\s+/g, ' ').trim()).slice(0, 80).join('') }
      records.push(record); prune()
      enriched.completion = record
    }
    return enriched
  }
  function query(value, projects) {
    prune()
    const match = typeof value === 'string' ? value.match(/^([^:]+):(\d+)$/) : null
    const n = match ? Number(match[2]) : NaN
    const reset = !match || match[1] !== epoch || !Number.isSafeInteger(n) || n < floor || n > sequence
    const allowed = new Set(projects)
    return { epoch, cursor: cursor(), reset, generations: Object.fromEntries(projects.map(p => [p, generation(p)])), records: reset ? [] : records.filter(r => allowed.has(r.project) && r.sequence > n).map(r => ({ ...r })),
      // First/reset connections may acknowledge viewed completions without replaying them.
      readCandidates: reset ? records.filter(r => allowed.has(r.project)).map(r => ({ ...r, userTextPreview: '' })) : [] }
  }
  return { observe, query }
}
export const completions = createCompletionLog()
