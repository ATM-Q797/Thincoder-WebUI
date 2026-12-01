import { useEffect, useRef, useSyncExternalStore } from "react"
import { UnreadController } from "./unreadController"
import type { CompletionScope } from "./unreadController"
import type { ServerEvent } from "./types"

export function useUnreadIndicators(project: string | null, chat: boolean, current: () => { project: string | null; chat: boolean }) {
  const ref = useRef<UnreadController | null>(null)
  if (!ref.current) ref.current = new UnreadController()
  const controller = ref.current
  const currentRef = useRef(current)
  currentRef.current = current
  const hydration = useRef({ epoch: 0, project: null as string | null })
  const selection = useRef(0)
  const counts = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const refresh = () => {
    const context = currentRef.current()
    controller.setContext({ ...context,
      hydrated: !!context.project && hydration.current.project === context.project,
      visible: document.visibilityState === "visible",
      focused: document.hasFocus(),
    })
  }
  const invalidate = () => {
    hydration.current = { epoch: hydration.current.epoch + 1, project: null }
    controller.invalidateView()
    return hydration.current.epoch
  }
  useEffect(() => controller.connect(), [controller])
  useEffect(() => {
    refresh()
    const resume = () => { refresh(); controller.resume() }
    window.addEventListener("focus", resume)
    window.addEventListener("blur", refresh)
    document.addEventListener("visibilitychange", resume)
    return () => {
      window.removeEventListener("focus", resume)
      window.removeEventListener("blur", refresh)
      document.removeEventListener("visibilitychange", resume)
    }
  }, [controller, project, chat]) // currentRef supplies fresh event context.

  return {
    counts,
    invalidate,
    beginSelection: () => { selection.current++; invalidate(); return selection.current },
    isSelectionCurrent: (epoch: number) => selection.current === epoch,
    isRunning: controller.isRunning,
    isCurrent: (epoch: number) => hydration.current.epoch === epoch,
    hydrated: (dir: string, epoch: number) => {
      if (hydration.current.epoch !== epoch || currentRef.current().project !== dir) return
      hydration.current.project = dir
      refresh()
    },
    setProjects: (projects: string[]) => controller.setProjects(projects),
    seedRecorded: (project: string, runId: string, scope: CompletionScope) => { refresh(); controller.seedRecorded(project, runId, scope) },
    completeRecorded: (project: string, runId: string, scope?: CompletionScope) => { refresh(); controller.completeRecorded(project, runId, scope) },
    observe: (event: ServerEvent) => {
      if (event.type === "session_changed" && event.project === currentRef.current().project) { selection.current++; invalidate() }
      refresh()
      controller.observe(event)
    },
  }
}
