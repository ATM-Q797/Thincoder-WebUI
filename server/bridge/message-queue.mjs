import { randomUUID } from "node:crypto"

/** Mutates only waiting items; never interrupts an active model call. */
export function queueState(st) {
  st.queueEpoch ??= randomUUID()
  st.queueRevision ??= 0
  return { epoch: st.queueEpoch, revision: st.queueRevision, paused: !!st.queuePaused,
    items: st.queue.map(({ msgId, text }) => ({ msgId, text })) }
}
export function changedQueue(st) {
  queueState(st)
  st.queueRevision++
  return queueState(st)
}
export class QueueConflict extends Error {
  constructor(st, message = "队列已变化，请按最新队列重试") {
    super(message); this.status = 409; this.queue = queueState(st)
  }
}
export function checkQueueVersion(st, version) {
  const state = queueState(st)
  if (!version || version.epoch !== state.epoch || version.revision !== state.revision) throw new QueueConflict(st)
}
export function editQueue(st, action, input) {
  st.queueClaims ??= new Map()
  if (action === "take") {
    if (typeof input.operationId !== "string" || !input.operationId || input.operationId.length > 128) throw Object.assign(new Error("缺少领取身份"), { status: 400 })
    const claim = st.queueClaims.get(input.operationId)
    if (claim) {
      if (claim.msgId !== input.msgId) throw new QueueConflict(st, "领取身份不能改用于另一项")
      return { queue: queueState(st), text: claim.text }
    }
  }
  checkQueueVersion(st, input)
  if (action === "reorder") {
    const ids = input.msgIds, byId = new Map(st.queue.map(item => [item.msgId, item]))
    if (!Array.isArray(ids) || ids.length !== st.queue.length || new Set(ids).size !== ids.length
      || ids.some(id => typeof id !== "string" || !byId.has(id))) throw new QueueConflict(st, "无效排序或队列已变化")
    st.queue = ids.map(id => byId.get(id))
  } else if (action === "remove" || action === "take") {
    const index = st.queue.findIndex(item => item.msgId === input.msgId)
    if (index < 0) throw new QueueConflict(st, "这条消息已开始执行或已被移除")
    const [item] = st.queue.splice(index, 1)
    if (action === "take") {
      st.queueClaims.set(input.operationId, item)
      if (st.queueClaims.size > 128) st.queueClaims.delete(st.queueClaims.keys().next().value)
      return { queue: changedQueue(st), text: item.text }
    }
  } else if (action === "resume") {
    st.queuePaused = false
  } else throw Object.assign(new Error("无效队列操作"), { status: 400 })
  return { queue: changedQueue(st) }
}
