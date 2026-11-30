import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const server = fileURLToPath(new URL('../.output/server/index.mjs', import.meta.url))
const port = 3900 + Math.floor(Math.random() * 100)
const origin = `http://127.0.0.1:${port}`
const canary = `CANARY_SECRET=${crypto.randomUUID()}`

let cwd: string
let child: ReturnType<typeof spawn>
const client = new Client({ name: 'security-test', version: '1.0.0' })

async function readResource(uri: string) {
  try {
    return JSON.stringify(await client.readResource({ uri }))
  }
  catch (error) {
    return String(error)
  }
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
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)))
})

after(async () => {
  await client.close()
  child?.kill()
  await rm(cwd, { recursive: true, force: true })
})

test('the file resource serves only its public files', async () => {
  assert.match(await readResource('file:///project/package.json'), /\{\\"name\\":\\"public\\"\}/)

  for (const uri of ['file:///project/.env', 'file:///project/x/../.env', 'file:///project/x%2F..%2F.env', 'file:///project/..%2F.env']) {
    const text = await readResource(uri)
    assert.ok(!text.includes(canary), uri)
  }
})
