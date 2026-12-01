export type QueueItem = { msgId: string; text: string }
export type QueueState = { epoch: string; revision: number; paused: boolean; items: QueueItem[] }
export type QueueVersion = Pick<QueueState, "epoch" | "revision">

export function moveQueueItem(items: QueueItem[], fromId: string, toId: string): string[] | null {
  const from = items.findIndex(item => item.msgId === fromId)
  const to = items.findIndex(item => item.msgId === toId)
  if (from < 0 || to < 0 || from === to) return null
  const ids = items.map(item => item.msgId)
  const [id] = ids.splice(from, 1)
  ids.splice(to, 0, id)
  return ids
}

/** Stale replies within an epoch cannot replace a newer SSE state. */
export function newerQueue(current: QueueState | undefined, incoming: QueueState): QueueState {
  if (current?.epoch === incoming.epoch && current.revision > incoming.revision) return current
  return incoming
}

export type DraftSnapshot = { text: string; start: number; end: number }
export class QueueDraftReturn {
  private undo: { key: string; replacement: string; before: DraftSnapshot } | null = null
  private pending = new Map<string, string[]>()
  receive(key: string, text: string, currentKey: string, before: DraftSnapshot): string | null {
    if (key !== currentKey) {
      this.pending.set(key, [...(this.pending.get(key) ?? []), text])
      return null
    }
    this.undo = { key, replacement: text, before }
    return text
  }
  pendingCount(key: string) { return this.pending.get(key)?.length ?? 0 }
  restorePending(key: string, before: DraftSnapshot): string | null {
    const items = this.pending.get(key)
    if (!items?.length) return null
    const text = items.shift()!
    if (!items.length) this.pending.delete(key)
    return this.receive(key, text, key, before)
  }
  undoReturn(key: string, text: string): DraftSnapshot | null {
    const saved = this.undo
    if (!saved || saved.key !== key || saved.replacement !== text) return null
    this.undo = null
    return saved.before
  }
  edited() { this.undo = null }
}
