export interface CompressionProgress {
  phase: "start" | "direct" | "map" | "merge" | "resize" | "failed" | "done"
  index?: number
  total?: number
  inputTokens?: number
  reason?: string
}

/** 内核 0.10.4/0.11.5 暂无 onCompressProgress；direct/map/merge/resize 为前向兼容占位。 */

/** UI vocabulary is local; no provider text is rendered or trusted. */
export function compressionProgressText(input: unknown): string | null {
  if (!input || typeof input !== "object") return null
  const p = input as CompressionProgress
  const count = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= 10000000 ? Number(n) : 0
  const step = `${count(p.index)}/${count(p.total)}`
  switch (p.phase) {
    case "start": return "正在压缩上下文…"
    case "direct": return "正在压缩上下文：整体摘要 1/1"
    case "map": return `正在压缩上下文：分段摘要 ${step}`
    case "merge": return `正在压缩上下文：合并摘要 ${step}`
    case "resize": return `上游拒绝超长输入；缩小摘要输入预算至 ${count(p.inputTokens)} tokens（${step}）`
    case "done": return "上下文压缩完成"
    case "failed": {
      const reasons: Record<string, string> = {
        cancelled: "已取消", authorization: "供应商授权或订阅被拒绝", "rate-limit": "供应商限流或配额不足",
        timeout: "供应商请求超时", network: "供应商网络请求失败", overhead: "固定开销或最小片段无法容纳",
        "no-progress": "摘要合并未收敛", limit: "达到有限恢复次数上限", "invalid-summary": "摘要为空或响应不完整",
        overflow: "上游上下文窗口超限", failed: "摘要请求失败",
      }
      return `压缩失败：${reasons[p.reason ?? ""] ?? reasons.failed}；原历史已保留`
    }
    default: return null
  }
}
