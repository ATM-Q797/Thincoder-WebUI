/** Compression lifecycle projection; only bounded counters and safe reason vocabulary reach SSE. */
const phases = new Set(['direct', 'map', 'merge', 'resize'])
export function compressionCallbacks({ st, project, bus, armCompressJob, clearCompressJob, touch }) {
  const emit = progress => bus.emit({ type: 'compress_progress', project, ...progress })
  return {
    onCompressStart: () => {
      if (st.dead) return
      armCompressJob(st, Date.now())
      emit({ phase: 'start' })
    },
    // 内核 0.10.4/0.11.5 暂无此回调；保留前向兼容占位，等内核加回调再启用。
    onCompressProgress: progress => {
      if (st.dead || !phases.has(progress?.phase)) return
      touch()
      const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000 ? n : 0
      emit({ phase: progress.phase, index: count(progress.index), total: count(progress.total), inputTokens: count(progress.inputTokens) })
    },
    onCompressFail: error => {
      if (st.dead) return
      clearCompressJob(st); touch()
      const text = String(error?.message ?? '')
      const reason = error?.name === 'AbortError' ? 'cancelled'
        : /authorization|subscription/i.test(text) ? 'authorization'
        : /rate limit|quota/i.test(text) ? 'rate-limit'
        : /timed out/i.test(text) ? 'timeout'
        : /network request failed/i.test(text) ? 'network'
        : /no input capacity|overhead|cannot fit|character fits/i.test(text) ? 'overhead'
        : /no progress/i.test(text) ? 'no-progress'
        : /exceeded.*(?:reductions|requests|levels)/i.test(text) ? 'limit'
        : /empty|incomplete|tool request|no content/i.test(text) ? 'invalid-summary'
        : /context window exceeded/i.test(text) ? 'overflow' : 'failed'
      emit({ phase: 'failed', reason })
    },
    onCompress: () => {
      if (st.dead) return
      clearCompressJob(st); touch()
      emit({ phase: 'done' })
      bus.emit({ type: 'compress', project })
    },
  }
}
