/** WebUI 命令单源：帮助、补全和路由共用；/new 与 /fast 由服务端原生处理，其余 kernel 命令交给内核。 */
export interface SlashCommand {
  name: string
  aliases?: string[]
  desc: string
  usage: string
  route: "kernel" | "local" | "thinking"
  takesArgs?: boolean
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: "fast", desc: "极速模式：本轮省略仪式动作，单轮生效（临时 Full Auto + 超时控制）", usage: "/fast", route: "kernel" },
  { name: "plan", desc: "切换 Plan 模式（只读探索，方案确认前不改文件）", usage: "/plan", route: "kernel" },
  { name: "new", desc: "新建会话（当前会话自动归档）", usage: "/new", route: "kernel" },
  { name: "eng", desc: "切换工程模式（设计评审 → 用户批准 → 实施）", usage: "/eng", route: "kernel" },
  { name: "goal", desc: "长期目标：查看 / 设定 / 取消", usage: "/goal [view | set <目标> | cancel]", route: "kernel", takesArgs: true },
  { name: "skills", desc: "列出项目技能（.thincoder/skills/）", usage: "/skills", route: "kernel" },
  { name: "init", desc: "生成 AGENTS.md 骨架", usage: "/init", route: "kernel" },
  { name: "think", aliases: ["t"], desc: "打开思考菜单 / 设置思考程度", usage: "/think（/t） [on | off | effort <level>]", route: "thinking" },
  { name: "config", desc: "打开设置页", usage: "/config", route: "local" },
  { name: "model", desc: "打开当前供应商的具体模型菜单", usage: "/model", route: "local" },
  { name: "mcp", desc: "打开 MCP 管理页", usage: "/mcp", route: "local" },
  { name: "help", desc: "显示 WebUI 命令用法", usage: "/help", route: "local" },
]
export const COMMAND_COMPLETIONS = SLASH_COMMANDS.flatMap((c) =>
  [c.name, ...(c.aliases ?? [])].map((name) => ({ ...c, name })))
export const commandHelp = () => SLASH_COMMANDS.map((c) => `${c.usage} — ${c.desc}`).join("\n")

export type ClassifiedInput =
  | { kind: "chat"; text: string }
  | { kind: "unknown"; text: string }
  | { kind: "command"; command: SlashCommand; args: string[] }

export function classifyInput(text: string): ClassifiedInput {
  const trimmed = text.trim()
  if (/[\r\n]/.test(text)) return { kind: "chat", text }
  const match = /^\/([^\s/\\]+)(?:\s+(.*))?$/.exec(trimmed)
  if (!match) return { kind: "chat", text }
  const name = match[1].toLowerCase()
  const command = SLASH_COMMANDS.find((c) => c.name === name || c.aliases?.includes(name))
  // 有结构的参数先识别：目标正文可含路径/URL，思考等级仍须走验证而非聊天。
  const structuredArgs = (name === "goal" && /^(set|view|cancel)(?:\s|$)/.test(match[2] ?? ""))
    || ((name === "think" || name === "t") && /^(on|off|effort)(?:\s|$)/.test(match[2] ?? ""))
  if (!structuredArgs && /^\/[^\r\n]*\//.test(trimmed)) return { kind: "chat", text }
  if (!command) return { kind: "unknown", text }
  return { kind: "command", command, args: match[2]?.trim().split(/\s+/).filter(Boolean) ?? [] }
}

export interface CommandPorts {
  chat: (text: string) => Promise<boolean>
  kernel: (name: string, args: string[]) => Promise<boolean>
  navigate: (target: "config" | "model" | "mcp") => void
  thinking: (action: "open" | "on" | "off" | "effort", level?: string) => Promise<boolean>
  feedback: (message: string, error?: boolean) => void
}

/** 门禁由调用方共享；显式普通发送只跳过分类，不绕过门禁。 */
export async function dispatchInput(text: string, ordinary: boolean, ports: CommandPorts): Promise<boolean> {
  const input = ordinary ? { kind: "chat" as const, text } : classifyInput(text)
  if (input.kind === "chat") return ports.chat(text)
  if (input.kind === "unknown") {
    ports.feedback("未识别的命令或有歧义的路径。可修改输入，或点击“按普通消息发送”。", true)
    return false
  }
  const { command: c, args } = input
  if (c.route === "kernel") return ports.kernel(c.name, args)
  if (c.route === "thinking") {
    if (!args.length) return ports.thinking("open")
    if (args.length === 1 && (args[0] === "on" || args[0] === "off")) return ports.thinking(args[0])
    if (args.length === 2 && args[0] === "effort") return ports.thinking("effort", args[1])
  } else if (!args.length) {
    if (c.name === "help") ports.feedback(commandHelp())
    else ports.navigate(c.name as "config" | "model" | "mcp")
    return true
  }
  ports.feedback(`用法：${c.usage}`, true)
  return false
}
