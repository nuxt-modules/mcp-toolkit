import { logger } from '@nuxt/kit'
import type { Nuxt } from 'nuxt/schema'
import type { McpHeaderValue, ModuleOptions } from '../../../../module'
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const log = logger.withTag('@nuxtjs/mcp-toolkit')

// Constants
// First-run npx may need to download the inspector (~50MB) before starting; the
// 60s ceiling covers cold starts on slow networks while the on-demand health
// check resolves immediately once the inspector is ready.
const INSPECTOR_TIMEOUT = 60000
const HEALTH_CHECK_TIMEOUT = 3000
const INSPECTOR_DEFAULT_CLIENT_PORT = 6274
const INSPECTOR_DEFAULT_SERVER_PORT = 6277
const HEALTH_CHECK_RETRIES = 5
const MAX_BUFFER_SIZE = 10240

const ERROR_PATTERNS = [
  /PORT IS IN USE/i,
  /EADDRINUSE/i,
  /address already in use/i,
  /port \d+ is already in use/i,
]

const NPMJS_REGISTRY = 'https://registry.npmjs.org'

/**
 * The Inspector's server config file, or `undefined` when there are no headers.
 * Headers often carry credentials, so they go through a file only this user
 * can read rather than the process arguments every local user can list.
 */
function inspectorConfig(
  mcpServerUrl: string,
  headers: Record<string, McpHeaderValue> = {},
): string | undefined {
  const entries: [string, string][] = []
  for (const [key, value] of Object.entries(headers)) {
    const name = key.trim()
    const values = (Array.isArray(value) ? value : [value])
      .map(entry => (typeof entry === 'string' ? entry.trim() : ''))
      .filter(Boolean)
    if (name && values.length) {
      entries.push([name, values.join(', ')])
    }
  }
  if (!entries.length) {
    return undefined
  }
  return JSON.stringify({
    mcpServers: {
      nuxt: { type: 'streamable-http', url: mcpServerUrl, headers: Object.fromEntries(entries) },
    },
  })
}

/** Write `inspectorConfig` to a fresh private directory, removed when the Inspector stops. */
export async function writeInspectorConfig(
  mcpServerUrl: string,
  headers?: Record<string, McpHeaderValue>,
): Promise<{ dir: string, path: string } | undefined> {
  const config = inspectorConfig(mcpServerUrl, headers)
  if (!config) {
    return undefined
  }
  const dir = await mkdtemp(join(tmpdir(), 'nuxt-mcp-inspector-'))
  const path = join(dir, 'config.json')
  await writeFile(path, config, { mode: 0o600 })
  return { dir, path }
}

export function inspectorNpxSpec(
  mcpServerUrl: string,
  processEnv: NodeJS.ProcessEnv = process.env,
  configPath?: string,
): { command: string, args: string[], env: NodeJS.ProcessEnv } {
  const registry = processEnv.MCP_INSPECTOR_REGISTRY || NPMJS_REGISTRY
  return {
    command: 'npx',
    args: [
      '--registry',
      registry,
      '-y',
      '@modelcontextprotocol/inspector',
      ...(configPath
        ? ['--config', configPath]
        : ['--transport', 'http', '--server-url', mcpServerUrl]),
    ],
    env: {
      ...processEnv,
      npm_config_registry: registry,
      NPM_CONFIG_REGISTRY: registry,
    },
  }
}

/**
 * MCP URL handed to the inspector. Loopback hosts become `localhost` so the
 * inspector's Node fetch can hit whichever stack Nuxt bound (`::1` or
 * `127.0.0.1`). Rewriting to `127.0.0.1` breaks the default IPv6 listen.
 */
export function inspectorMcpUrl(
  devServerUrl: string | undefined,
  route: string,
  https: boolean,
  port: number,
): string {
  const protocol = https ? 'https' : 'http'
  const parsed = new URL(devServerUrl || `${protocol}://localhost:${port}`)
  if (parsed.hostname === '::1' || parsed.hostname === '[::1]' || parsed.hostname === '127.0.0.1') {
    parsed.hostname = 'localhost'
  }
  const origin = `${parsed.origin}${parsed.pathname}`.replace(/\/$/, '')
  return `${origin}${route}`
}

let inspectorProcess: ChildProcess | null = null
let inspectorUrl: string | null = null
let isReady = false
let promise: Promise<void> | null = null
let proxyAuthToken: string | null = null
let configDir: string | null = null

function resetState() {
  inspectorProcess = null
  inspectorUrl = null
  isReady = false
  proxyAuthToken = null
  if (configDir) {
    rmSync(configDir, { recursive: true, force: true })
    configDir = null
  }
}

function buildInspectorUrl(baseUrl: string, mcpServerUrl: string, token?: string | null): string {
  const urlObj = new URL(baseUrl)
  urlObj.searchParams.set('transport', 'streamable-http')
  urlObj.searchParams.set('serverUrl', mcpServerUrl)
  if (token) {
    urlObj.searchParams.set('MCP_PROXY_AUTH_TOKEN', token)
  }
  return urlObj.toString()
}

function extractProxyToken(text: string): string | null {
  // The MCP Inspector emits the token in two distinct places depending on
  // version: `Session token: <hex>` and the pre-filled URL on the
  // `🔗 Open inspector with token pre-filled: …?MCP_PROXY_AUTH_TOKEN=<hex>`
  // line. Either is enough to authenticate the iframe embed.
  const sessionMatch = text.match(/Session token:\s+([a-f0-9]+)/i)
  if (sessionMatch?.[1]) return sessionMatch[1]
  const urlMatch = text.match(/MCP_PROXY_AUTH_TOKEN=([a-f0-9]+)/i)
  return urlMatch?.[1] ?? null
}

function limitBuffer(buffer: string, maxSize: number): string {
  if (buffer.length <= maxSize) {
    return buffer
  }
  return buffer.slice(-maxSize)
}

function getInspectorClientPort(): number {
  if (process.env.CLIENT_PORT) {
    const port = Number.parseInt(process.env.CLIENT_PORT, 10)
    if (!Number.isNaN(port) && port > 0 && port < 65536) {
      return port
    }
  }
  if (process.env.MCP_INSPECTOR_PORT) {
    const port = Number.parseInt(process.env.MCP_INSPECTOR_PORT, 10)
    if (!Number.isNaN(port) && port > 0 && port < 65536) {
      return port
    }
  }
  return INSPECTOR_DEFAULT_CLIENT_PORT
}

function getInspectorServerPort(): number {
  if (process.env.SERVER_PORT) {
    const port = Number.parseInt(process.env.SERVER_PORT, 10)
    if (!Number.isNaN(port) && port > 0 && port < 65536) {
      return port
    }
  }
  return INSPECTOR_DEFAULT_SERVER_PORT
}

function buildInspectorBaseUrl(port: number): string {
  return `http://localhost:${port}`
}

function containsError(text: string): boolean {
  return ERROR_PATTERNS.some(pattern => pattern.test(text))
}

async function waitForInspectorReady(url: string): Promise<boolean> {
  for (let attempt = 0; attempt < HEALTH_CHECK_RETRIES; attempt++) {
    try {
      const controller = new AbortController()
      const timeoutId = setTimeout(() => controller.abort(), HEALTH_CHECK_TIMEOUT)

      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
      })

      clearTimeout(timeoutId)

      if (response.status >= 200 && response.status < 400) {
        if (!proxyAuthToken) {
          const text = await response.text().catch(() => '')
          const token = extractProxyToken(text)
          if (token) {
            proxyAuthToken = token
          }
        }
        return true
      }
    }
    catch {
      if (attempt < HEALTH_CHECK_RETRIES - 1) {
        continue
      }
    }
  }

  return false
}

function cleanupListeners(
  process: ChildProcess,
  handlers: {
    stdout?: (data: Buffer) => void
    stderr?: (data: Buffer) => void
    error?: (error: Error) => void
    exit?: (code: number | null) => void
  },
): void {
  if (handlers.stdout && process.stdout) {
    process.stdout.removeListener('data', handlers.stdout)
  }
  if (handlers.stderr && process.stderr) {
    process.stderr.removeListener('data', handlers.stderr)
  }
  if (handlers.error) {
    process.removeListener('error', handlers.error)
  }
  if (handlers.exit) {
    process.removeListener('exit', handlers.exit)
  }
}

async function launchMcpInspector(nuxt: Nuxt, options: ModuleOptions): Promise<void> {
  if (inspectorProcess) {
    return
  }

  const route = options.route || '/mcp'
  const mcpServerUrl = inspectorMcpUrl(
    nuxt.options.devServer?.url,
    route,
    Boolean(nuxt.options.devServer?.https),
    nuxt.options.devServer?.port || 3000,
  )
  const inspectorClientPort = getInspectorClientPort()
  const inspectorServerPort = getInspectorServerPort()
  const inspectorBaseUrl = buildInspectorBaseUrl(inspectorClientPort)

  log.info('🚀 Launching MCP Inspector...')

  try {
    const config = await writeInspectorConfig(mcpServerUrl, options.inspector?.headers)
    configDir = config?.dir ?? null
    const spec = inspectorNpxSpec(mcpServerUrl, undefined, config?.path)
    inspectorProcess = spawn(spec.command, spec.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...spec.env,
        MCP_AUTO_OPEN_ENABLED: 'true',
        CLIENT_PORT: String(inspectorClientPort),
        SERVER_PORT: String(inspectorServerPort),
      },
      shell: globalThis.process.platform === 'win32',
    })

    const childProcess = inspectorProcess
    let stdoutBuffer = ''
    let stderrBuffer = ''
    let isResolved = false
    let timeoutId: NodeJS.Timeout | null = null

    await new Promise<void>((res, rej) => {
      const resolve = () => {
        if (timeoutId) {
          clearTimeout(timeoutId)
        }
        cleanupListeners(childProcess, handlers)
        res()
      }
      const reject = (error: Error) => {
        if (timeoutId) {
          clearTimeout(timeoutId)
        }
        cleanupListeners(childProcess, handlers)
        resetState()
        rej(error)
      }

      const handlers = {
        stdout: (data: Buffer) => {
          const text = data.toString()
          stdoutBuffer += text
          stdoutBuffer = limitBuffer(stdoutBuffer, MAX_BUFFER_SIZE)

          if (!proxyAuthToken) {
            const token = extractProxyToken(text)
            if (token) {
              proxyAuthToken = token
            }
          }

          // Fast path: the inspector prints "🔗 Open inspector with token
          // pre-filled: http://localhost:6274/?MCP_PROXY_AUTH_TOKEN=…" once
          // it is fully ready. We only short-circuit the polling delay when
          // the token has already been captured, otherwise we'd hand
          // DevTools an iframe URL the inspector rejects as unauthenticated.
          if (!isResolved && proxyAuthToken && /Open inspector with token|MCP Inspector .*running/i.test(stdoutBuffer)) {
            isResolved = true
            log.success(`✅ MCP Inspector is ready at ${inspectorBaseUrl}`)
            handleUrlDetected(inspectorBaseUrl, mcpServerUrl, timeoutId, resolve)
          }
        },
        stderr: (data: Buffer) => {
          const text = data.toString()
          stderrBuffer += text
          stderrBuffer = limitBuffer(stderrBuffer, MAX_BUFFER_SIZE)

          if (!proxyAuthToken) {
            const token = extractProxyToken(text)
            if (token) {
              proxyAuthToken = token
            }
          }

          if (containsError(stderrBuffer) && !isResolved) {
            isResolved = true
            log.error('❌ MCP Inspector port is already in use')
            handleError(
              new Error('MCP Inspector port is already in use. Please stop any running Inspector instances.'),
              timeoutId,
              reject,
            )
          }
        },
        error: (error: Error) => {
          if (!isResolved) {
            isResolved = true
            log.error(`❌ Failed to start inspector process: ${error.message}`)
            handleError(error, timeoutId, reject)
          }
        },
        exit: (code: number | null) => {
          if (!isResolved) {
            isResolved = true
            const errorOutput = stderrBuffer || stdoutBuffer || 'No output'
            const lastLines = errorOutput.split('\n').slice(-10).join('\n')
            const errorMessage = code !== 0 && code !== null
              ? `MCP Inspector exited with code ${code}. Last output:\n${lastLines}`
              : `MCP Inspector exited unexpectedly. Last output:\n${lastLines}`

            log.error(`❌ Inspector process exited with code ${code ?? 'null'}`)
            handleError(new Error(errorMessage), timeoutId, reject)
          }
        },
      }

      childProcess.stdout?.on('data', handlers.stdout)
      childProcess.stderr?.on('data', handlers.stderr)
      childProcess.on('error', handlers.error)
      childProcess.on('exit', handlers.exit)

      const startHealthCheck = async () => {
        for (let delay = 500; delay <= 3000; delay += 500) {
          await new Promise(res => setTimeout(res, delay))

          if (isResolved) {
            return
          }

          if (childProcess.killed || childProcess.exitCode !== null) {
            if (!isResolved) {
              isResolved = true
              const errorOutput = stderrBuffer || stdoutBuffer || 'Process exited unexpectedly'
              log.error(`❌ Inspector process exited before health check (code: ${childProcess.exitCode})`)
              handleError(
                new Error(`MCP Inspector process exited before health check. Output:\n${errorOutput.slice(0, 500)}`),
                timeoutId,
                reject,
              )
            }
            return
          }

          const isReady = await waitForInspectorReady(inspectorBaseUrl)
          if (isReady && !isResolved) {
            isResolved = true
            log.success(`✅ MCP Inspector is ready at ${inspectorBaseUrl}`)
            handleUrlDetected(inspectorBaseUrl, mcpServerUrl, timeoutId, resolve)
            return
          }
        }

        if (!isResolved) {
          log.warn('⚠️ Inspector health check failed')
        }
      }

      startHealthCheck().catch((error) => {
        if (!isResolved) {
          isResolved = true
          handleError(error, timeoutId, reject)
        }
      })

      timeoutId = setTimeout(() => {
        if (!isResolved) {
          isResolved = true
          const errorOutput = stderrBuffer || stdoutBuffer || 'Unknown error'
          const lastLines = errorOutput.split('\n').slice(-10).join('\n')
          log.error(`❌ Inspector startup timeout after ${INSPECTOR_TIMEOUT}ms`)
          handleError(
            new Error(`MCP Inspector failed to start - timeout after ${INSPECTOR_TIMEOUT}ms.\nLast output:\n${lastLines}`),
            null,
            reject,
          )
        }
      }, INSPECTOR_TIMEOUT)
    })
  }
  catch (error) {
    log.error('❌ Failed to launch MCP Inspector:', error)
    resetState()
    throw error
  }
}

function handleUrlDetected(
  baseUrl: string,
  mcpServerUrl: string,
  timeoutId: NodeJS.Timeout | null,
  resolve: () => void,
): void {
  if (timeoutId) {
    clearTimeout(timeoutId)
  }

  // DevTools hands custom tab metadata to any client that reaches its RPC
  // without checking its auth token, so the proxy token stays in the terminal.
  inspectorUrl = buildInspectorUrl(baseUrl, mcpServerUrl)
  if (proxyAuthToken) {
    log.info(`🔑 MCP Inspector link with its session token: ${buildInspectorUrl(baseUrl, mcpServerUrl, proxyAuthToken)}`)
  }
  isReady = true
  resolve()
}

function handleError(
  error: Error,
  timeoutId: NodeJS.Timeout | null,
  reject: (error: Error) => void,
): void {
  if (timeoutId) {
    clearTimeout(timeoutId)
  }
  reject(error)
}

function stopMcpInspector() {
  if (inspectorProcess) {
    inspectorProcess.kill()
    resetState()
  }
}

export function addDevToolsCustomTabs(nuxt: Nuxt, options: ModuleOptions) {
  if (!options.enabled) {
    return
  }

  // DevTools hooks are not in the Nuxt hook types, and `@nuxt/devtools-kit` is not a dependency of this module.
  const registerCustomHook = nuxt.hook as (name: string, callback: (...args: unknown[]) => void) => void
  const callCustomHook = nuxt.callHook as (name: string) => Promise<unknown>

  registerCustomHook('devtools:customTabs', (tabsArg) => {
    const tabs = tabsArg as { push: (tab: Record<string, unknown>) => number }
    tabs.push({
      category: 'server',
      name: 'mcp-inspector',
      title: 'MCP Inspector',
      icon: 'i-lucide-circuit-board',
      view: {
        type: 'launch',
        description: isReady && inspectorUrl
          ? 'The official inspector is a full-page app, so it opens in a new tab rather than inside this panel.'
          : 'Launch MCP Inspector to test/debug your MCP server',
        actions: [
          ...(isReady && inspectorUrl
            ? [{ label: 'Open Inspector', src: inspectorUrl }]
            : [{
                label: promise ? 'Starting...' : 'Launch Inspector',
                pending: !!promise,
                handle() {
                  promise = promise || launchMcpInspector(nuxt, options).then(() => {
                    callCustomHook('devtools:customTabs:refresh')
                  }).finally(() => {
                    promise = null
                  })
                  return promise
                },
              }]),
          ...(inspectorProcess
            ? [{
                label: 'Stop Inspector',
                handle() {
                  stopMcpInspector()
                  promise = null
                },
              }]
            : []),
        ],
      },
    })
  })

  nuxt.hook('close', () => {
    stopMcpInspector()
  })
}
