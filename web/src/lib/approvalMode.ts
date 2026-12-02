import type { ApprovalMode } from "./types"

export type ModeStatus = { mode: ApprovalMode; pendingMode: ApprovalMode | null; modeRevision: number }
const modes: ApprovalMode[] = ["suggest", "auto-edit", "full-auto"]

/** HTTP responses and live events share a server revision per project. */
export class ApprovalModes {
  private states = new Map<string, ModeStatus>()
  get(project: string): ModeStatus | undefined { return this.states.get(project) }
  reset() { this.states.clear() }
  accept(project: string, input: unknown): ModeStatus | undefined {
    const s = input as Partial<ModeStatus> | null
    if (!s || !modes.includes(s.mode as ApprovalMode)) return this.get(project)
    const next: ModeStatus = { mode: s.mode!, pendingMode: s.pendingMode ?? null, modeRevision: s.modeRevision ?? 0 }
    if (next.pendingMode !== null && !modes.includes(next.pendingMode)) return this.get(project)
    const old = this.get(project)
    if (old && old.modeRevision > next.modeRevision) return old
    this.states.set(project, next)
    return next
  }
}

export function approvalModeLabel(mode: ApprovalMode, pendingMode: ApprovalMode | null = null) {
  const labels = { suggest: "逐项审批", "auto-edit": "写盘免批", "full-auto": "全部放行" }
  return labels[pendingMode ?? mode] + (pendingMode ? "（已预约）" : "")
}
