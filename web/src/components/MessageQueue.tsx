import { useRef, useState } from "react"
import { moveQueueItem, type QueueState, type QueueVersion, type QueueItem } from "../lib/messageQueue"

export type QueueAction = (project: string, action: "remove" | "reorder" | "take" | "resume", version: QueueVersion,
  input?: { msgId?: string; msgIds?: string[]; operationId?: string }) => Promise<{ queue: QueueState; text?: string }>

type Props = { project: string | null; queue?: QueueState; action?: QueueAction;
  onReturn: (item: QueueItem, operationId: string) => Promise<void> }

export default function MessageQueue({ project, queue, action, onReturn }: Props) {
  const [working, setWorking] = useState(false)
  const [error, setError] = useState("")
  const drag = useRef<{ id: string; epoch: string; revision: number } | null>(null)
  const claims = useRef(new Map<string, string>())
  if (!project || !queue?.items.length) return null
  const run = async (operation: () => Promise<unknown>) => {
    if (working) return
    setWorking(true); setError("")
    try { await operation() } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setWorking(false) }
  }
  const reorder = (from: string, to: string) => {
    const ids = moveQueueItem(queue.items, from, to)
    if (ids) void run(() => action!(project, "reorder", queue, { msgIds: ids }))
  }
  return (
    <section className="mb-2 rounded-xl border border-line bg-surface2 p-2" aria-label="待发送队列" title="服务重启后待发送队列清空">
      <div className="mb-1 flex items-center justify-between text-xs text-t4">
        <span>待发送（{queue.items.length}）{queue.paused ? " · 已暂停" : ""}</span>
        {queue.paused && <button type="button" disabled={working} onClick={() => void run(() => action!(project, "resume", queue))}>继续队列</button>}
      </div>
      <ol className="max-h-52 space-y-1 overflow-y-auto">
        {queue.items.map((item, index) => (
          <li key={item.msgId} data-queue-id={item.msgId}
            onDragOver={event => { if (drag.current) event.preventDefault() }}
            onDrop={event => {
              event.preventDefault()
              const saved = drag.current; drag.current = null
              if (!saved || saved.epoch !== queue.epoch || saved.revision !== queue.revision) return
              reorder(saved.id, item.msgId)
            }}
            className="flex items-start gap-2 rounded-lg border border-line px-2 py-1.5 text-xs text-t2">
            <button type="button" draggable={!working} disabled={working} aria-label={`拖动第${index + 1}条排队消息`} title="拖动排序；上下方向键也可移动"
              onDragStart={event => { drag.current = { id: item.msgId, epoch: queue.epoch, revision: queue.revision }; event.dataTransfer.setData("text/plain", item.msgId); event.dataTransfer.effectAllowed = "move" }}
              onDragEnd={() => { drag.current = null }}
              onKeyDown={event => {
                const target = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1 : -1
                if (target >= 0 && target < queue.items.length) { event.preventDefault(); reorder(item.msgId, queue.items[target].msgId) }
              }} className="cursor-grab touch-none text-t4">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="currentColor"><circle cx="5" cy="4" r="1"/><circle cx="11" cy="4" r="1"/><circle cx="5" cy="8" r="1"/><circle cx="11" cy="8" r="1"/><circle cx="5" cy="12" r="1"/><circle cx="11" cy="12" r="1"/></svg>
            </button>
            <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</span>
            <button type="button" disabled={working} aria-label="删除排队消息" title="删除" onClick={() => void run(() => action!(project, "remove", queue, { msgId: item.msgId }))} className="text-t4 hover:text-red-400">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="M3 4h10M6 2h4M4 4l.7 10h6.6L12 4M6.5 6v5M9.5 6v5"/></svg>
            </button>
            <button type="button" disabled={working} aria-label="退回输入框" title="退回输入框" onClick={() => void run(async () => {
              const id = claims.current.get(item.msgId) ?? crypto.randomUUID()
              claims.current.set(item.msgId, id)
              await onReturn(item, id)
              claims.current.delete(item.msgId)
            })} className="text-t4 hover:text-accent">
              <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.4"><path d="m3 10 7.5-7.5 3 3L6 13l-4 1zM9 4l3 3M3 10l3 3"/></svg>
            </button>
          </li>
        ))}
      </ol>
      {error && <p role="alert" className="mt-1 text-xs text-red-400">{error}</p>}
    </section>
  )
}
