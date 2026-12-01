import type { NotificationSettingsModel } from "../lib/useNotifications"

export default function NotificationSettings({ notifications }: { notifications: NotificationSettingsModel }) {
  return <section className="mb-7 rounded-xl border border-line bg-surface px-4 py-3.5">
    <label className="flex items-center gap-3 text-sm text-t1">
      <input type="checkbox" checked={notifications.enabled} disabled={notifications.busy}
        onChange={event => { void notifications.setEnabled(event.target.checked) }} className="accent-accent" />
      系统桌面通知
    </label>
    <p role="status" className="mt-2 text-xs text-t3">{notifications.busy ? "正在请求浏览器权限…" : notifications.message}</p>
    <p className="mt-2 text-xs text-t4">仅在网页打开并连接时提醒新的审批或提问；不包含参数或问题正文。首次连接不补发历史请求。多标签页可能重复提醒，系统免打扰可能阻止显示。</p>
  </section>
}
