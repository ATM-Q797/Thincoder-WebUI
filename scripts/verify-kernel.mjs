#!/usr/bin/env node
/**
 * scripts/verify-kernel.mjs — 内核组合自检（固定流程）
 *
 * 校验：WebUI 版本、package.json 精确 pin、lock 根与实装版本、kernel-compat.json
 * 已验证组合、适配层加载与必需函数。任何一项不符退出非零。
 */
import { readFileSync } from "node:fs"
import { join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"))

let failed = 0
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`)
  if (!ok) failed++
}

const pkg = read("package.json")
const lock = read("package-lock.json")
const compat = read("kernel-compat.json")
const current = compat.current ?? {}

check("matrix webui version", compat.webui === pkg.version, `${compat.webui} / ${pkg.version}`)
check("package thincoder pin", pkg.dependencies?.thincoder === current.thincoder, `${pkg.dependencies?.thincoder} / ${current.thincoder}`)
check("package core pin", pkg.dependencies?.["@thincoder/core"] === current.core, `${pkg.dependencies?.["@thincoder/core"]} / ${current.core}`)

const lockRoot = lock.packages?.[""]?.dependencies ?? {}
check("lock root thincoder", lockRoot.thincoder === current.thincoder, `${lockRoot.thincoder} / ${current.thincoder}`)
check("lock root core", lockRoot["@thincoder/core"] === current.core, `${lockRoot["@thincoder/core"]} / ${current.core}`)
check("lock thincoder", lock.packages?.["node_modules/thincoder"]?.version === current.thincoder, lock.packages?.["node_modules/thincoder"]?.version)
check("lock core", lock.packages?.["node_modules/@thincoder/core"]?.version === current.core, lock.packages?.["node_modules/@thincoder/core"]?.version)

let installedCli = "missing"
let installedCore = "missing"
try { installedCli = read("node_modules/thincoder/package.json").version } catch { /* 下面报失败 */ }
try { installedCore = read("node_modules/@thincoder/core/package.json").version } catch { /* 下面报失败 */ }
check("installed thincoder", installedCli === current.thincoder, `${installedCli} / ${current.thincoder}`)
check("installed core", installedCore === current.core, `${installedCore} / ${current.core}`)

const verified = (compat.verified ?? []).some((p) => p.webui === compat.webui && p.thincoder === current.thincoder && p.core === current.core)
check("current pair is verified", verified, verified ? "in kernel-compat.json" : "missing from verified[]")

try {
  const { loadThincoder } = await import(pathToFileURL(join(root, "server/bridge/thincoder.mjs")).href)
  const t = await loadThincoder()
  check("adapter versions", t.version === current.thincoder && t.coreVersion === current.core, `${t.version} / ${t.coreVersion}`)
  check("adapter core dir", typeof t.dir === "string" && t.dir.length > 0, t.dir)
  check("required surface", typeof t.agent?.runAgent === "function" && typeof t.tools?.assembleBuiltinTools === "function" && typeof t.session?.applySession === "function", "agent/tools/session")
} catch (e) {
  check("adapter load", false, e instanceof Error ? e.message : String(e))
}

console.log("verified combinations:")
for (const p of compat.verified ?? []) {
  console.log(`  ${p.webui} / ${p.thincoder} / ${p.core}${p.date ? ` (${p.date})` : ""}${p.notes ? ` — ${p.notes}` : ""}`)
}

console.log(failed ? `\nFAILED: ${failed} check(s)` : "\nOK: kernel combination verified")
process.exitCode = failed ? 1 : 0
