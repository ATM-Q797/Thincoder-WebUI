import { useEffect, useRef, useSyncExternalStore } from "react"
import { NotificationController, NOTIFICATION_PREF, type CompletionIdentity, type RequestIdentity } from "./notificationController"

export function useNotifications(pending: RequestIdentity[], projects: string[], ready: boolean, onOpen: (request: RequestIdentity | null) => void, onComplete: (target: CompletionIdentity | null) => void) {
  const ref = useRef<NotificationController | null>(null)
  if (!ref.current) ref.current = new NotificationController({
    supported: () => window.isSecureContext && "Notification" in window,
      isViewing: () => document.visibilityState === "visible" && document.hasFocus(),
      permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    read: (local, key) => (local ? localStorage : sessionStorage).getItem(key),
    write: (local, key, value) => (local ? localStorage : sessionStorage).setItem(key, value),
    create: (title, body) => new Notification(title, { body }),
    focus: () => window.focus(),
  })
  const controller = ref.current
  controller.onOpen = onOpen
  controller.onComplete = onComplete
  const state = useSyncExternalStore(controller.subscribe, () => controller.state)
  useEffect(() => { controller.update(pending, projects, ready) }, [controller, pending, projects, ready])
  useEffect(() => {
    const storage = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === NOTIFICATION_PREF || event.key === null)) controller.syncPreference()
    }
    window.addEventListener("focus", controller.refresh)
    window.addEventListener("storage", storage)
    document.addEventListener("visibilitychange", controller.refresh)
    return () => {
      window.removeEventListener("focus", controller.refresh)
      window.removeEventListener("storage", storage)
      document.removeEventListener("visibilitychange", controller.refresh)
      controller.dispose()
    }
  }, [controller])
  return {
    ...state,
    setEnabled: (enabled: boolean) => controller.setEnabled(enabled),
    complete: (project: string, userText: string, runId: string, digest = false, normal = true) => controller.complete(project, userText, runId, digest, normal),
  }
}
export type NotificationSettingsModel = ReturnType<typeof useNotifications>
