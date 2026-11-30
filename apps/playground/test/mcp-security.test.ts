import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const server = fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url))
const port = 3900 + Math.floor(Math.random() * 100)
const origin = `http://127.0.0.1:${port}`
const canary = `CANARY_SECRET=${crypto.randomUUID()}`

let cwd: string
let child: ReturnType<typeof spawn>
let apiKey: string

function mcp(path: string, body: object, key?: string) {
  return fetch(`${origin}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'accept': 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
  })
}

function readResource(uri: string, key?: string) {
  return mcp('/mcp', { method: 'resources/read', params: { uri } }, key)
}

before(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'playground-security-'))
  await writeFile(join(cwd, '.env'), canary)
  await writeFile(join(cwd, 'package.json'), '{"name":"public"}')
  child = spawn(process.execPath, [server], { cwd, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' })
  for (let attempt = 0; ; attempt++) {
    try {
      await fetch(origin)
      break
    }
    catch (error) {
      if (attempt === 100) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }

  const headers = { 'content-type': 'application/json', origin }
  const signUp = await fetch(`${origin}/api/auth/sign-up/email`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: `${crypto.randomUUID()}@example.test`, password: 'playground-password', name: 'Security test' }),
  })
  assert.equal(signUp.status, 200)
  const cookie = signUp.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const created = await fetch(`${origin}/api/auth/api-key/create`, { method: 'POST', headers: { ...headers, cookie }, body: '{"name":"test"}' })
  apiKey = (await created.json()).key
})

after(async () => {
  child?.kill()
  await rm(cwd, { recursive: true, force: true })
})

test('every MCP route spelling requires an API key', async () => {
  for (const path of ['/mcp', '/mcp/']) {
    for (const key of [undefined, 'not-a-key']) {
      const { status } = await mcp(path, { method: 'tools/list' }, key)
      assert.ok([401, 403].includes(status), `${path} with ${key ?? 'no key'}: ${status}`)
    }
  }
  assert.equal((await mcp('/mcp/', { method: 'tools/list' }, apiKey)).status, 200)
})

test('the file resource serves only its public files', async () => {
  const allowed = await (await readResource('file:///project/package.json', apiKey)).json()
  assert.equal(allowed.result.contents[0].text, '{"name":"public"}')

  for (const uri of ['file:///project/x%2F..%2F.env', 'file:///project/.env', 'file:///project/..%2F.env']) {
    const text = await (await readResource(uri, apiKey)).text()
    assert.ok(!text.includes(canary), uri)
    assert.ok(JSON.parse(text).error, uri)
  }
})
