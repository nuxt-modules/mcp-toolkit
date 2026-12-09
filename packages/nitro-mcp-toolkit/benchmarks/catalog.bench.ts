import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { cpus, release, tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { join, resolve } from 'pathe'
import { H3Event, toResponse } from 'h3'
import { createHooks } from 'hookable'
import { defineMcpHandler, defineTool } from 'h3-mcp'
import { z } from 'zod'
import type { McpHooks } from '../src/runtime/index.ts'

const protocol = '2026-07-28'
/** Rows in the `large` workload's result, about 300 KB on the wire. */
export const LARGE_ROWS = 2000
type Workload = 'call' | 'catalog' | 'subset' | 'selection' | 'large'
type Fetcher = (request: Request) => Promise<Response>
type Fixture = { fetch: Fetcher; url: string; close: () => Promise<void> }

async function compare() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: 'string' },
      repeats: { type: 'string', default: '3' },
      time: { type: 'string', default: '1000' },
    },
  })
  assert(
    positionals.length >= 1 && positionals.length <= 2,
    'Usage: pnpm bench:nitro <baseline-ref> [candidate-ref=HEAD] [--output <directory>] [--repeats 3] [--time 1000]',
  )
  const repeats = Number(values.repeats)
  const time = Number(values.time)
  assert(Number.isSafeInteger(repeats) && repeats > 0, 'repeats must be a positive integer')
  assert(Number.isSafeInteger(time) && time > 0, 'time must be a positive number of milliseconds')
  const packageDir = fileURLToPath(new URL('..', import.meta.url))
  const root = resolve(packageDir, '../..')
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const baseline = git('rev-parse', '--verify', '--end-of-options', `${positionals[0]}^{commit}`)
  const candidate = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${positionals[1] ?? 'HEAD'}^{commit}`,
  )
  const startedAt = new Date().toISOString()
  const output = values.output
    ? resolve(values.output)
    : join(packageDir, 'benchmarks/results', startedAt.replaceAll(':', '-'))
  const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')
  const dependencies = Object.fromEntries(
    ['vitest', 'h3', 'h3-mcp', 'hookable', 'jose', 'zod'].map((name) => [
      name,
      z
        .object({ version: z.string() })
        .parse(
          JSON.parse(readFileSync(join(packageDir, 'node_modules', name, 'package.json'), 'utf8')),
        ).version,
    ]),
  )
  const metadata = {
    startedAt,
    baseline,
    candidate,
    harnessRevision: git('rev-parse', 'HEAD'),
    harnessHash: hash(import.meta.filename),
    lockfileHash: hash(join(root, 'pnpm-lock.yaml')),
    configHash: hash(join(packageDir, 'vitest.config.ts')),
    dependencies,
    dependencyMode: 'both revisions use the current installed dependencies',
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      os: release(),
      cpu: cpus()[0]?.model,
    },
    repeats,
    time,
    iterations: 100,
    warmupTime: 500,
    warmupIterations: 20,
    throws: true,
    protocol,
  }
  mkdirSync(resolve(output, '..'), { recursive: true })
  mkdirSync(output)
  const temporary = mkdtempSync(join(tmpdir(), 'nitro-benchmark-'))
  // `writeResult` only writes inside the Vitest root.
  mkdirSync(join(packageDir, 'benchmarks/results'), { recursive: true })
  const stored = mkdtempSync(join(packageDir, 'benchmarks/results/.stored-'))
  try {
    for (const [name, revision] of Object.entries({ baseline, candidate })) {
      const directory = join(temporary, name)
      mkdirSync(directory)
      const archive = execFileSync(
        'git',
        [
          'archive',
          revision,
          'packages/nitro-mcp-toolkit/src',
          'packages/nitro-mcp-toolkit/package.json',
        ],
        { cwd: root, maxBuffer: 64 * 1024 * 1024 },
      )
      execFileSync('tar', ['-xf', '-', '-C', directory], { input: archive })
      symlinkSync(
        join(packageDir, 'node_modules'),
        join(directory, 'packages/nitro-mcp-toolkit/node_modules'),
        'junction',
      )
    }
    const summary = [
      '# Catalog comparison',
      `Baseline: \`${baseline}\`\n\nCandidate: \`${candidate}\``,
      'Vitest/Tinybench statistics for each repeat follow. Comparisons use the previous repeat’s baseline when the candidate runs first. Read error estimates and repeat variation before interpreting small changes.',
    ]
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const revision of repeat % 2 ? ['baseline', 'candidate'] : ['candidate', 'baseline']) {
        const filename = `${revision}-${repeat}`
        const args = [
          join(packageDir, 'node_modules/vitest/vitest.mjs'),
          'bench',
          '--run',
          '--reporter=default',
          '--reporter=json',
          `--outputFile.json=${join(output, `${filename}.json`)}`,
        ]
        process.stderr.write(`Repeat ${repeat}/${repeats}: ${revision}\n`)
        const stdout = execFileSync(process.execPath, args, {
          cwd: packageDir,
          encoding: 'utf8',
          timeout: 300_000,
          maxBuffer: 32 * 1024 * 1024,
          env: {
            ...process.env,
            NO_COLOR: '1',
            FORCE_COLOR: '0',
            MCP_BENCH_ENTRY: pathToFileURL(
              join(temporary, revision, 'packages/nitro-mcp-toolkit/src/runtime/index.ts'),
            ).href,
            MCP_BENCH_TIME: String(time),
            ...(revision === 'baseline'
              ? { MCP_BENCH_WRITE: join(stored, filename) }
              : {
                  MCP_BENCH_BASELINE: join(stored, `baseline-${repeat % 2 ? repeat : repeat - 1}`),
                }),
          },
        })
        writeFileSync(join(output, `${filename}.txt`), stdout)
        summary.push(`## ${revision}, repeat ${repeat}\n\n\`\`\`text\n${stdout}\n\`\`\``)
        process.stdout.write(stdout)
      }
    }
    cpSync(import.meta.filename, join(output, 'catalog.bench.ts'))
    cpSync(join(packageDir, 'vitest.config.ts'), join(output, 'vitest.config.ts'))
    cpSync(join(root, 'pnpm-lock.yaml'), join(output, 'pnpm-lock.yaml'))
    writeFileSync(join(output, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n')
    writeFileSync(join(output, 'summary.md'), summary.join('\n\n') + '\n')
    process.stderr.write(`Saved benchmark to ${output}\n`)
  } finally {
    rmSync(temporary, { recursive: true, force: true })
    rmSync(stored, { recursive: true, force: true })
  }
}

async function registerBenchmarks() {
  const { test, beforeAll, afterAll } = await import('vitest')
  const entry: Partial<typeof import('../src/runtime/index.ts')> &
    Pick<typeof import('../src/runtime/index.ts'), 'createMcpHandler' | 'defineMcpTool'> =
    await import(process.env.MCP_BENCH_ENTRY!)
  const { createMcpHandler, defineMcpTool, mcpHooksObserver } = entry
  const hookable = createHooks<McpHooks>()
  for (const name of [
    'mcp:request',
    'mcp:request:end',
    'mcp:operation',
    'mcp:operation:end',
    'mcp:auth',
    'mcp:tool:called',
  ] as const)
    hookable.hook(name, () => {})
  // Revisions without observers ignore the option, so their observed cases measure the plain path.
  const observed = {
    observers: Array.from({ length: 3 }, (_, i) => ({
      name: `noop-${i}`,
      request: () => ({ end: () => {} }),
      operation: () => ({ end: () => {} }),
      auth: () => {},
    })),
    hookable: mcpHooksObserver ? [mcpHooksObserver(hookable)] : [],
  }
  // Observers sit above the engine, so the SDK project would repeat the same measurement.
  const observing = process.env.MCP_TEST_ENGINE !== 'sdk'
  const fixtures = new Map<string, Fixture>()
  beforeAll(async () => {
    for (const count of [10, 100, 1000]) {
      const definitions = Array.from({ length: count }, (_, i) => ({
        name: `tool-${i}`,
        inputSchema: z.object({ value: z.number() }),
        handler: ({ value }: { value: number }) => ({
          content: [{ type: 'text' as const, text: String(value + 1) }],
        }),
      }))
      const bare = defineMcpHandler({
        name: 'nitro-mcp-server',
        version: '0.0.0',
        tools: definitions.map((definition) => defineTool(definition)),
      })
      const toolkit = createMcpHandler({
        tools: definitions.map((definition) => defineMcpTool(definition)),
      })
      fixtures.set(`${count}/toolkit`, await createFixture(toolkit.fetch))
      // A revision without per-caller catalogs ignores `toolEnabled` and measures the plain path.
      const perCaller = createMcpHandler({
        tools: definitions.map((definition) => defineMcpTool(definition)),
        toolEnabled: async () => true,
      })
      fixtures.set(`${count}/perCaller`, await createFixture(perCaller.fetch))
      for (const [name, observers] of Object.entries(observed)) {
        const handler = createMcpHandler({
          tools: definitions.map((definition) => defineMcpTool(definition)),
          observers,
        })
        fixtures.set(`${count}/${name}`, await createFixture(handler.fetch))
      }
      fixtures.set(
        `${count}/bare`,
        await createFixture(async (request) => {
          const event = new H3Event(request)
          return toResponse(await bare(event), event)
        }),
      )
    }
    const rows = Array.from({ length: LARGE_ROWS }, (_, i) => ({
      id: i,
      name: `row-${i}`,
      tags: ['a', 'b'],
      score: i / 3,
    }))
    const large = Array.from({ length: 10 }, (_, i) => ({
      name: `tool-${i}`,
      inputSchema: z.object({ value: z.number() }),
      handler: () => ({ rows }),
    }))
    const bareLarge = defineMcpHandler({
      name: 'nitro-mcp-server',
      version: '0.0.0',
      tools: large.map((definition) =>
        defineTool({
          ...definition,
          handler: () => ({
            content: [{ type: 'text' as const, text: JSON.stringify({ rows }) }],
            structuredContent: { rows },
          }),
        }),
      ),
    })
    fixtures.set(
      'large/bare',
      await createFixture(async (request) => {
        const event = new H3Event(request)
        return toResponse(await bareLarge(event), event)
      }),
    )
    for (const [name, observers] of Object.entries({ toolkit: [], ...observed })) {
      const handler = createMcpHandler({
        tools: large.map((definition) => defineMcpTool(definition)),
        observers,
      })
      fixtures.set(`large/${name}`, await createFixture(handler.fetch))
    }
  })
  afterAll(async () => {
    await Promise.all([...fixtures.values()].map((fixture) => fixture.close()))
  })
  for (const count of [10, 100, 1000]) {
    for (const transport of ['memory', 'http'] as const) {
      for (const workload of ['call', 'catalog', 'subset', 'selection', 'large'] as const) {
        // A result's size does not depend on the catalog, so one catalog size covers it.
        if (workload === 'large' && count !== 10) continue
        test(`${count}/${transport}/${workload}`, async ({ bench }) => {
          const implementations =
            workload === 'subset' || workload === 'selection'
              ? ['toolkit']
              : (workload === 'call' || workload === 'large') && observing
                ? ['toolkit', 'bare', ...Object.keys(observed)]
                : ['toolkit', 'bare']
          if (workload === 'call' || workload === 'catalog') implementations.push('perCaller')
          const file = (directory: string, implementation: string) =>
            join(directory, `${count}-${transport}-${workload}-${implementation}.json`)
          const registrations = implementations.map((implementation) =>
            bench(
              implementation,
              process.env.MCP_BENCH_WRITE
                ? { writeResult: file(process.env.MCP_BENCH_WRITE, implementation) }
                : {},
              async () => {
                const fixture = fixtures.get(
                  `${workload === 'large' ? 'large' : count}/${implementation}`,
                )
                assert(fixture, 'Benchmark fixture was not prepared')
                await exercise(fixture, count, transport, workload)
              },
            ),
          )
          const baseline = process.env.MCP_BENCH_BASELINE
          if (baseline) {
            for (const implementation of implementations) {
              registrations.push(
                bench.from(`baseline ${implementation}`, file(baseline, implementation)),
              )
            }
          }
          const options = {
            time: Number(process.env.MCP_BENCH_TIME),
            iterations: 100,
            warmupTime: 500,
            warmupIterations: 20,
            throws: true,
          }
          if (registrations.length === 1) await registrations[0].run(options)
          else await bench.compare(...registrations, options)
        })
      }
    }
  }
}

async function createFixture(serve: Fetcher): Promise<Fixture> {
  const server = createServer(async (request, response) => {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const headers = new Headers()
      for (const [name, value] of Object.entries(request.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(',') : value)
      }
      const result = await serve(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers,
          body: Buffer.concat(chunks),
        }),
      )
      response.writeHead(result.status, Object.fromEntries(result.headers))
      response.end(Buffer.from(await result.arrayBuffer()))
    } catch (error) {
      response.destroy(error instanceof Error ? error : new Error(String(error)))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}/mcp`
  return {
    fetch: serve,
    url,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  }
}

export async function exercise(
  fixture: Pick<Fixture, 'fetch' | 'url'>,
  count: number,
  transport: 'memory' | 'http',
  workload: Workload,
) {
  let cursor: string | undefined
  let found = 0
  let pages = 0
  const cursors = new Set<string>()
  do {
    const method = workload === 'catalog' ? 'tools/list' : 'tools/call'
    const name = `tool-${count - 1}`
    const request = new Request(fixture.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': protocol,
        'mcp-method': method,
        ...(workload === 'catalog' ? {} : { 'mcp-name': name }),
        ...(workload === 'subset' ? { 'x-mcp-tools': name } : {}),
        ...(workload === 'selection'
          ? {
              'x-mcp-tools': Array.from(
                { length: Math.ceil(count / 10) },
                (_, i) => `tool-${count - 1 - i}`,
              ).join(','),
            }
          : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...(workload === 'catalog' ? { cursor } : { name, arguments: { value: 41 } }),
          _meta: {
            'io.modelcontextprotocol/protocolVersion': protocol,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    })
    const response = await (transport === 'http' ? fetch(request) : fixture.fetch(request))
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert(payload && typeof payload === 'object' && 'result' in payload, JSON.stringify(payload))
    const result = payload.result
    assert(result && typeof result === 'object')
    assert(!('isError' in result && result.isError), JSON.stringify(payload))
    pages++
    if (workload === 'catalog') {
      assert('tools' in result && Array.isArray(result.tools))
      found += result.tools.length
      const next = 'nextCursor' in result ? result.nextCursor : undefined
      assert(next === undefined || typeof next === 'string')
      if (next) {
        assert(!cursors.has(next), `Repeated cursor: ${next}`)
        cursors.add(next)
      }
      cursor = next
    } else if (workload === 'large') {
      const { content, structuredContent } = z
        .object({
          content: z.tuple([z.object({ text: z.string() })]),
          structuredContent: z.object({ rows: z.array(z.unknown()) }),
        })
        .parse(result)
      assert.equal(structuredContent.rows.length, LARGE_ROWS)
      assert.equal(content[0].text, JSON.stringify(structuredContent))
    } else {
      assert('content' in result && Array.isArray(result.content))
      assert.equal(result.content[0].text, '42')
    }
  } while (cursor)
  if (workload === 'catalog') assert.equal(found, count)
  return pages
}

if (import.meta.main) await compare()
else if (process.env.MCP_BENCH_ENTRY) await registerBenchmarks()
