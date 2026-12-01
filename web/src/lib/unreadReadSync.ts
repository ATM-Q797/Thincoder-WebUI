/** Transient same-origin transport. Wire data contains only SHA-256 completion digests. */
export type ReadSyncMessage = { version: 2; source: string; type: "read" | "hello"; tokens: string[] }
const CHANNEL = "thincoder-webui-unread-v2"
const STORAGE = "tcw-unread-read-v2"
const CHUNK = 128

export class UnreadReadSync {
  private channel: BroadcastChannel | null = null
  private active = false
  private source = ""
  private onRead: (tokens: string[]) => void = () => {}
  private readTokens: () => string[] = () => []

  connect(onRead: (tokens: string[]) => void, readTokens: () => string[]) {
    this.disconnect()
    this.active = true
    this.source = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
    this.onRead = onRead
    this.readTokens = readTokens
    try {
      if (typeof BroadcastChannel === "function") {
        this.channel = new BroadcastChannel(CHANNEL)
        this.channel.addEventListener("message", this.onMessage)
      }
    } catch { this.channel = null }
    if (typeof window !== "undefined") window.addEventListener("storage", this.onStorage)
    this.resume()
    return () => this.disconnect()
  }

  private onMessage = (event: MessageEvent<unknown>) => this.receive(event.data)
  private onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE || !event.newValue) return
    try { this.receive(JSON.parse(event.newValue)) } catch { /* Ignore malformed signals. */ }
  }
  private receive(value: unknown) {
    if (!this.active || !value || typeof value !== "object") return
    const message = value as Partial<ReadSyncMessage>
    if (message.version !== 2 || typeof message.source !== "string" || message.source === this.source) return
    if (message.type === "hello") { this.sendRead(this.readTokens()); return }
    if (message.type !== "read" || !Array.isArray(message.tokens) || message.tokens.length > CHUNK
      || !message.tokens.every(t => typeof t === "string" && /^[a-f0-9]{64}$/.test(t))) return
    this.onRead(message.tokens)
  }
  private send(message: ReadSyncMessage) {
    if (!this.active) return
    if (this.channel) {
      // Also send the transient storage signal: another open page may have
      // fallen back to storage even while this page can use BroadcastChannel.
      try { this.channel.postMessage(message) } catch { this.channel.close(); this.channel = null }
    }
    try {
      // A signal, not a database: never load a previous value and remove immediately.
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE, JSON.stringify({ ...message, nonce: Math.random().toString(36) }))
        localStorage.removeItem(STORAGE)
      }
    } catch { /* Blocked storage degrades to this page's local read state. */ }
  }
  sendRead(tokens: string[]) {
    for (let i = 0; i < tokens.length; i += CHUNK) {
      this.send({ version: 2, source: this.source, type: "read", tokens: tokens.slice(i, i + CHUNK) })
    }
  }
  resume() { this.send({ version: 2, source: this.source, type: "hello", tokens: [] }) }
  disconnect() {
    this.active = false
    if (this.channel) { this.channel.removeEventListener("message", this.onMessage); this.channel.close() }
    this.channel = null
    if (typeof window !== "undefined") window.removeEventListener("storage", this.onStorage)
    this.onRead = () => {}
    this.readTokens = () => []
  }
}

export async function completionReadToken(identity: string): Promise<string> {
  const bytes = new TextEncoder().encode(identity)
  if (!globalThis.crypto?.subtle) throw new Error("Secure digest unavailable: cross-page read synchronization disabled")
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")
}
