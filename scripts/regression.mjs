#!/usr/bin/env node
/**
 * scripts/regression.mjs — 升级回归（固定流程）
 *
 * 在临时 HOME + 临时项目下启动本机服务，跑不依赖模型的接口回归：
 * 版本、项目、状态、队列、新建会话、草稿往返、完成记录、会话列表、队列恢复。
 * 不读真实配置、不调真实模型；真实模型回合另做手动冒烟。
 */
import { spawn } from "node:child_process"
import { createServer, createConnection } from "node:net"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const compat = JSON.parse(readFileSync(join(root, "kernel-compat.json"), "utf8"))
const failures = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failures.push(name)
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once("error", reject)
    srv.listen(0, "127.0.0.1", () => {
      const port = srv.address().port
      srv.close(() => resolve(port))
    })
  })
}

function waitPort(port, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      const sock = createConnection({ port, host: "127.0.0.1" })
      sock.once("connect", () => { sock.destroy(); resolve() })
      sock.once("error", () => {
        sock.destroy()
        if (Date.now() - started > timeout) reject(new Error("server port timeout"))
        else setTimeout(tick, 150)
      })
    }
    tick()
  })
}

const temp = mkdtempSync(join(tmpdir(), "tcw-regression-"))
const home = join(temp, "home")
const project = join(temp, "project")
mkdirSync(home, { recursive: true })
mkdirSync(project, { recursive: true })
writeFileSync(join(project, "README.md"), "# regression fixture\n")
const projectReal = realpathSync(project)

let child
try {
  const port = await freePort()
  child = spawn(process.execPath, ["server/index.mjs", "--port", String(port), "--host", "127.0.0.1", "--no-open"], {
    cwd: root,
    env: { ...process.env, HOME: home, USERPROFILE: home },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let log = ""
  child.stdout.on("data", (d) => { log += String(d) })
  child.stderr.on("data", (d) => { log += String(d) })

  await waitPort(port)
  const tokenFile = join(home, ".thincoder-webui", "token")
  let token = ""
  for (let i = 0; i < 100 && !token; i++) {
    if (existsSync(tokenFile)) token = readFileSync(tokenFile, "utf8").trim()
    else await sleep(100)
  }
  if (!token) throw new Error("token file not created")

  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" }
  async function call(path, opts = {}) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers, ...opts })
    let body
    try { body = await r.json() } catch { body = await r.text() }
    return { status: r.status, body }
  }

  const v = await call("/api/version")
  check("version", v.status === 200 && v.body.thincoder === compat.current.thincoder && v.body.webui === pkg.version, JSON.stringify(v.body))

  const add = await call("/api/projects", { method: "POST", body: JSON.stringify({ dir: projectReal }) })
  check("add project", add.status === 200, `status ${add.status}`)

  const st = await call("/api/state")
  check("state includes project", st.status === 200 && (st.body.projects ?? []).includes(projectReal))

  const q = await call("/api/queue?project=" + encodeURIComponent(projectReal))
  check("queue shape", q.status === 200 && typeof q.body.queue?.epoch === "string")

  const ns = await call("/api/sessions/new", { method: "POST", body: JSON.stringify({ project: projectReal }) })
  check("new session", ns.status === 200, `status ${ns.status}`)

  const put = await call("/api/draft", { method: "PUT", body: JSON.stringify({ project: projectReal, draft: "regression-draft" }) })
  check("draft save", put.status === 200 && put.body.saved === true, JSON.stringify(put.body))

  const get = await call("/api/draft?project=" + encodeURIComponent(projectReal))
  check("draft roundtrip", get.status === 200 && get.body.draft === "regression-draft", JSON.stringify(get.body))

  const comp = await call("/api/completions")
  check("completions shape", comp.status === 200 && typeof comp.body.epoch === "string")

  const sess = await call("/api/sessions?project=" + encodeURIComponent(projectReal))
  check("sessions list", sess.status === 200 && Boolean(sess.body.current))

  const resume = await call("/api/queue/resume", { method: "POST", body: JSON.stringify({ project: projectReal, epoch: q.body.queue.epoch, revision: q.body.queue.revision }) })
  check("queue resume", resume.status === 200, `status ${resume.status}`)

  // 启动闸反证：写一份没有已验证组合的矩阵，服务必须非零退出、不能 listen
  const badCompatPath = join(temp, "bad-compat.json")
  writeFileSync(badCompatPath, JSON.stringify({ ...compat, verified: [] }, null, 2))
  const badPort = await freePort()
  const bad = spawn(process.execPath, ["server/index.mjs", "--port", String(badPort), "--host", "127.0.0.1", "--no-open"], {
    cwd: root,
    env: { ...process.env, HOME: home, USERPROFILE: home, THINCODER_WEBUI_COMPAT_PATH: badCompatPath },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let badLog = ""
  bad.stdout.on("data", (d) => { badLog += String(d) })
  bad.stderr.on("data", (d) => { badLog += String(d) })
  const outcome = await Promise.race([
    new Promise((resolve) => bad.once("exit", (code) => resolve(code))),
    sleep(5000).then(() => "timeout"),
  ])
  if (outcome === "timeout") { try { bad.kill("SIGKILL") } catch { /* already gone */ } }
  check("startup rejects unverified pair", outcome !== 0 && outcome !== "timeout", `exit ${outcome}`)
  if (outcome === 0 || outcome === "timeout") console.error(badLog.replace(/token=[^\s&]+/g, "token=<redacted>"))

  if (failures.length) {
    const safe = log.replace(/token=[^\s&]+/g, "token=<redacted>")
    console.error("\nserver log tail:\n" + safe.split("\n").slice(-20).join("\n"))
  }
} catch (e) {
  check("regression harness", false, e instanceof Error ? e.message : String(e))
} finally {
  if (child) {
    child.kill("SIGTERM")
    await Promise.race([
      new Promise((r) => child.once("exit", r)),
      sleep(2000).then(() => { try { child.kill("SIGKILL") } catch { /* already gone */ } }),
    ])
  }
  try { rmSync(temp, { recursive: true, force: true }) } catch { /* best effort */ }
}

console.log(failures.length ? `\nFAILED: ${failures.length} check(s)` : "\nOK: regression passed")
process.exit(failures.length ? 1 : 0)
