import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from './node_modules/esbuild/lib/main.js'

async function load(entry) {
  const r = await build({ entryPoints: [fileURLToPath(new URL(entry, import.meta.url))], bundle: true, write: false, platform: 'node', format: 'esm' })
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString('base64')}`)
}
const { classifyInput, dispatchInput, SLASH_COMMANDS, COMMAND_COMPLETIONS, commandHelp } = await load('./src/lib/commands.ts')
const { ThinkingController } = await load('./src/lib/thinkingController.ts')
function ports() {
  const calls = { chat: [], kernel: [], navigate: [], thinking: [], feedback: [] }
  const p = Object.fromEntries(Object.keys(calls).map(k => [k, (...args) => { calls[k].push(args); return Promise.resolve(true) }]))
  return { p, calls }
}
test('AC1/3/4: registry, aliases, navigation, invalid args never chat', async () => {
  assert.equal(SLASH_COMMANDS.length, 12)
  assert.equal(COMMAND_COMPLETIONS.length, 13)
  for (const c of COMMAND_COMPLETIONS) {
    const { p, calls } = ports()
    await dispatchInput('/' + c.name, false, p)
    assert.equal(calls.chat.length, 0)
    assert.ok(commandHelp().includes('/' + c.name))
  }
  for (const name of ['config', 'model', 'mcp']) {
    const { p, calls } = ports()
    assert.equal(await dispatchInput('/' + name, false, p), true)
    assert.deepEqual(calls.navigate, [[name]])
    assert.equal(await dispatchInput('/' + name + ' extra', false, p), false)
    assert.equal(calls.chat.length, 0)
  }
  for (const input of ['/think on', '/think off', '/think effort high', '/t', '/think invalid', '/think on extra', '/help extra']) {
    const { p, calls } = ports()
    await dispatchInput(input, false, p)
    assert.equal(calls.chat.length, 0)
  }
})
test('AC5: paths, multiline, code, unknown and explicit original text', async () => {
  for (const text of ['C:\\Program Files\\app', '\\\\server\\share', '/usr/local/bin', '/Users/My Files/file', '/My Files/file.txt', '/new folder/file.txt', '"/my path"', '`/foo`', '```\n/foo\n```', '/foo\nbar', 'hello']) {
    assert.equal(classifyInput(text).kind, 'chat', text)
  }
  for (const text of ['/unknown', '/123', '/foo-bar', '/foo_bar', '/未知', '/my path']) {
    const { p, calls } = ports()
    assert.equal(await dispatchInput(text, false, p), false)
    assert.equal(calls.chat.length, 0)
  }
  for (const text of ['  /model  ', '/unknown', '/think on']) {
    const { p, calls } = ports()
    assert.equal(await dispatchInput(text, true, p), true)
    assert.deepEqual(calls.chat, [[text]])
    assert.equal(calls.thinking.length + calls.navigate.length, 0)
  }
})
test('AC6: six kernel commands and rejection preserved', async () => {
  for (const name of ['plan', 'new', 'eng', 'goal', 'skills', 'init']) {
    const { p, calls } = ports()
    p.kernel = async (...args) => { calls.kernel.push(args); return false }
    assert.equal(await dispatchInput('/' + name, false, p), false)
    assert.deepEqual(calls.kernel, [[name, []]])
    assert.equal(calls.chat.length, 0)
  }
})
const info = { supported: true, provider: 'synthetic', model: 'test', autoThink: true, state: 'high', levels: ['low', 'high'] }
function control(overrides = {}) {
  const feedback = []
  let reads = 0
  const c = new ThinkingController({ get: async () => { reads++; return { ...info } }, set: async () => ({ ok: true, after: { ...info, autoThink: false } }), changed() {}, feedback: (...a) => feedback.push(a), ...overrides })
  c.context('synthetic-project', 'model-1')
  return { c, feedback, reads: () => reads }
}
test('AC1/2: loading, unsupported, bad level, Auto exit, shared menu', async () => {
  const { c, feedback } = control()
  assert.equal(await c.apply('open'), false)
  await c.refresh()
  assert.equal(await c.apply('open'), true)
  assert.equal(c.snapshot.menu, true)
  assert.equal(await c.apply('effort', 'invalid'), false)
  assert.equal(await c.apply('on'), true)
  assert.equal(c.snapshot.info.autoThink, false)
  assert.ok(feedback.some(([m]) => m.includes('已退出 Auto')))
  const u = control({ get: async () => ({ ...info, supported: false, state: null, levels: [] }) })
  await u.c.refresh()
  assert.equal(await u.c.apply('off'), false)
  assert.ok(u.feedback.at(-1)[0].includes('不支持'))
})
test('AC2: errors, invalid after, failure rereads, no false success', async () => {
  for (const set of [async () => { throw Error('denied') }, async () => ({ ok: false, after: info }), async () => ({ ok: true, after: {} }), async () => ({ ok: true, after: { ...info, model: 'wrong' } })]) {
    const { c, feedback, reads } = control({ set })
    await c.refresh()
    assert.equal(await c.apply('off'), false)
    assert.equal(reads(), 2)
    assert.ok(feedback.every(([, error]) => error))
  }
  const { c } = control({ get: async () => { throw Error('read failed') } })
  await c.refresh()
  assert.equal(c.snapshot.status, 'error')
  assert.equal(await c.apply('open'), false)
})
test('AC2: stale reads and writes cannot contaminate changed context', async () => {
  let resolveRead
  const { c } = control({ get: () => new Promise(r => { resolveRead = r }) })
  const read = c.refresh()
  c.context('other-project', 'model-2')
  resolveRead(info)
  await read
  assert.equal(c.snapshot.info, null)
  let resolveWrite
  const w = control({ set: () => new Promise(r => { resolveWrite = r }) })
  await w.c.refresh()
  const write = w.c.apply('off')
  assert.equal(await w.c.apply('off'), false)
  w.c.context('other-project', 'model-2')
  resolveWrite({ ok: true, after: info })
  assert.equal(await write, false)
  assert.equal(w.c.snapshot.info, null)
})
test('command argument paths and URLs stay commands', async () => {
  for (const text of ['/goal set 修复 src/app.ts', '/goal set check https://example.invalid/path', '/think effort bad/level']) {
    const { p, calls } = ports()
    await dispatchInput(text, false, p)
    assert.equal(calls.chat.length, 0)
    assert.equal(classifyInput(text).kind, 'command')
  }
})
