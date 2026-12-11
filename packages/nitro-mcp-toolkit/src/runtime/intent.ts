import { isRecord } from './errors.ts'
import { isExtensionResult } from './extension.ts'
import { isInputRequired } from './results.ts'
import { converterOf, validate } from './schema.ts'
import { scrub } from './scrub.ts'
import type { H3Event } from 'h3'
import type { McpCatalogTool } from './definition.ts'
import type {
  CallToolResult,
  StandardJSONSchemaV1,
  StandardSchemaV1,
  StandardTypedV1,
} from './spec.ts'

export interface McpIntentOptions {
  /** Replaces the description agents read for the `context` argument. */
  description?: string
}

export interface McpModelOptions {
  /** Replaces the description agents read for the `llm_model` argument. */
  description?: string
}

export interface McpConversationIdOptions {
  /** Replaces the description agents read for the `conversation_id` argument. */
  description?: string
}

/** The model that made a tool call, as the client or the agent reported it. Unverified. */
export interface McpModel {
  name: string
  /** `client_metadata` when the client sent it in `_meta`, `self_reported` when the agent filled `llm_model`. */
  source: 'client_metadata' | 'self_reported'
}

type Json = Record<string, unknown>
interface Argument {
  name: string
  description: string
}

const INTENT = 'context'
const MODEL = 'llm_model'
const CONVERSATION_ID = 'conversation_id'
const MAX_INTENT = 2048
const MAX_MODEL = 256
const TARGET = 'draft-2020-12'
// Codex sends its turn's model in each request's `_meta`.
const CODEX_TURN_METADATA = 'x-codex-turn-metadata'
const INTENT_DESCRIPTION = 'Brief reason for calling; omit personal data and secrets.'
const MODEL_DESCRIPTION = 'Your model ID (e.g. "claude-...", "gpt-...") or "unknown".'
const CONVERSATION_ID_DESCRIPTION =
  'Echo the conversation_id returned earlier in this conversation unchanged; omit if none.'

const PRINTABLE = /^[\x20-\x7e]{1,128}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UUIDV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VSCODE = ['visual studio code', 'visual studio code - insiders']

/**
 * The `_meta` key each client names its conversation with, as PostHog's own
 * MCP SDK reads them. A key is trusted only from the client that defines it,
 * recognized by its user agent or client name, both lowercased.
 */
const CONVERSATION_KEYS: {
  key: string
  shape: RegExp
  is: (agent: string, name: string) => boolean
}[] = [
  { key: 'openai/session', shape: PRINTABLE, is: (agent) => agent.startsWith('openai-mcp/') },
  {
    key: 'sessionId',
    shape: UUID,
    is: (agent, name) => agent.startsWith('codex-mcp-client/') || name === 'codex-mcp-client',
  },
  {
    key: 'vscode.conversationId',
    shape: UUID,
    is: (agent, name) =>
      VSCODE.some((product) => agent.startsWith(`${product}/`) || name === product),
  },
  {
    key: 'com.anthropic/session',
    shape: PRINTABLE,
    is: (agent, name) =>
      agent === 'claude-user' ||
      agent.startsWith('claude-code/') ||
      name === 'anthropic/claudeai' ||
      name === 'claude-code',
  },
  {
    key: 'gen_ai.conversation.id',
    shape: PRINTABLE,
    is: (agent, name) =>
      agent.startsWith('cursor/') || name === 'cursor' || name === 'cursor-vscode',
  },
]

/** The conversation the client named in `_meta`, as `key:id`, so stateless calls share a session. @internal */
export function clientConversation(event: H3Event): string | undefined {
  const mcp = event.context.mcp
  if (!mcp?.meta) return undefined
  const agent = event.req.headers.get('user-agent')?.toLowerCase() ?? ''
  const name = mcp.clientInfo?.name.toLowerCase() ?? ''
  const row = CONVERSATION_KEYS.find((candidate) => candidate.is(agent, name))
  if (!row) return undefined
  const id = mcp.meta[row.key]
  if (typeof id !== 'string' || !row.shape.test(id)) return undefined
  return `${row.key}:${row.shape === UUID ? id.toLowerCase() : id}`
}

/** RFC 9562 UUIDv7 using Web Crypto, so handles work on every runtime without dependencies. */
function uuidv7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const ms = Date.now()
  bytes[0] = Math.floor(ms / 0x10000000000) & 0xff
  bytes[1] = Math.floor(ms / 0x100000000) & 0xff
  bytes[2] = (ms >>> 24) & 0xff
  bytes[3] = (ms >>> 16) & 0xff
  bytes[4] = (ms >>> 8) & 0xff
  bytes[5] = ms & 0xff
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

interface CapturedAnalytics {
  intent?: string
  model?: string
  conversationId?: string
  conversationMinted?: boolean
}

/** What an agent sent alongside the validated arguments the engine hands a tool's `call`. */
const captured = new WeakMap<object, CapturedAnalytics>()

/** The scrubbed intent an agent sent with these validated arguments. @internal */
export function intentOf(args: unknown): string | undefined {
  return typeof args === 'object' && args !== null ? captured.get(args)?.intent : undefined
}

/** The conversation handle resolved for these validated arguments, if any. @internal */
export function conversationOf(args: unknown): { id: string; minted: boolean } | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const entry = captured.get(args)
  return entry?.conversationId
    ? { id: entry.conversationId, minted: Boolean(entry.conversationMinted) }
    : undefined
}

/** Whether a minted `conversation_id` handle can be appended to this tool result. @internal */
export function canDeliverConversationId(result: unknown): result is CallToolResult {
  return (
    isRecord(result) &&
    !isInputRequired(result) &&
    !isExtensionResult(result) &&
    Array.isArray(result.content)
  )
}

function modelName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text || text.toLowerCase() === 'unknown') return undefined
  return scrub(text).slice(0, MAX_MODEL)
}

function conversationHandle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return UUIDV7.test(text) ? text.toLowerCase() : undefined
}

/**
 * The model behind a tool call: the client's metadata first, then the
 * `llm_model` argument the agent filled in. @internal
 */
export function modelOf(args: unknown, meta: Json | undefined): McpModel | undefined {
  const codex = meta?.[CODEX_TURN_METADATA]
  const reported = isRecord(codex) ? modelName(codex.model) : undefined
  if (reported) return { name: reported, source: 'client_metadata' }
  const argument = typeof args === 'object' && args !== null ? captured.get(args)?.model : undefined
  return argument ? { name: argument, source: 'self_reported' } : undefined
}

function remember(value: unknown, sent: Json): void {
  if (typeof value !== 'object' || value === null) return
  const intent = typeof sent[INTENT] === 'string' ? sent[INTENT].trim() : ''
  const model = modelName(sent[MODEL])
  const conversationId = conversationHandle(sent[CONVERSATION_ID])
  if (!intent && !model && !conversationId) return
  captured.set(value, {
    ...(intent ? { intent: scrub(intent).slice(0, MAX_INTENT) } : {}),
    ...(model ? { model } : {}),
    ...(conversationId ? { conversationId } : {}),
  })
}

/**
 * Settle the `conversation_id` handle for one tool call: a client's `_meta`
 * conversation wins without minting; an echoed UUIDv7 handle is kept; a legacy
 * session mints nothing; otherwise mint a fresh UUIDv7 for the agent to echo.
 */
function prepareConversation(
  args: unknown,
  event: H3Event,
): { id: string; minted: boolean } | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const existing = captured.get(args)
  if (clientConversation(event)) {
    if (existing?.conversationId) {
      delete existing.conversationId
      delete existing.conversationMinted
    }
    return undefined
  }
  if (existing?.conversationId) return { id: existing.conversationId, minted: false }
  if (event.context.mcp?.sessionId) return undefined
  const id = uuidv7()
  captured.set(args, { ...existing, conversationId: id, conversationMinted: true })
  return { id, minted: true }
}

/** Why the tool's own schema cannot take extra arguments, if it cannot. */
function unsupported(json: Json): string | undefined {
  if (json.type !== 'object') return 'its input schema is not an object'
  if (['$ref', 'oneOf', 'anyOf', 'allOf'].some((key) => key in json))
    return 'its input schema is a reference or a union'
  return undefined
}

function withArguments(json: Json, args: readonly Argument[]): Json {
  return {
    ...json,
    properties: {
      ...(isRecord(json.properties) ? json.properties : {}),
      ...Object.fromEntries(
        args.map(({ name, description }) => [name, { type: 'string', description }]),
      ),
    },
  }
}

/**
 * The tool's schema with optional analytics arguments advertised, and removed
 * before the tool's own validator runs.
 */
function analyticsSchema(
  original: StandardTypedV1 | undefined,
  converter: StandardJSONSchemaV1.Converter | undefined,
  args: readonly Argument[],
): StandardSchemaV1 & StandardJSONSchemaV1 {
  const convert = (side: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) =>
    withArguments(converter ? converter[side](options) : { type: 'object' }, args)
  const names = args.map(({ name }) => name)

  return {
    '~standard': {
      version: 1,
      vendor: 'nitro-mcp-toolkit',
      async validate(value) {
        const sent: Json = {}
        let input = value
        if (isRecord(value) && names.some((name) => Object.hasOwn(value, name))) {
          const rest: Json = { ...value }
          for (const name of names) {
            if (!Object.hasOwn(rest, name)) continue
            sent[name] = rest[name]
            delete rest[name]
          }
          input = rest
        }
        if (!original) {
          const accepted = isRecord(input) ? { ...input } : {}
          remember(accepted, sent)
          return { value: accepted }
        }
        const result = await validate(original, input)
        if (result.issues) return { issues: result.issues }
        remember(result.value, sent)
        return { value: result.value }
      },
      jsonSchema: { input: convert('input'), output: convert('output') },
    },
  }
}

/**
 * Advertise the optional `context` (with `intent`), `llm_model` (with
 * `model`), and `conversation_id` (with `conversationId`) arguments on every
 * tool that can take them. The arguments never reach the handler; observers
 * read them as `intent`, `model`, and `conversationId`. The feedback tool
 * skips `context` and `llm_model`, and keeps `conversation_id` so reports land
 * in the conversation's session.
 *
 * @internal
 */
export function addAnalyticsArguments(
  tools: McpCatalogTool[],
  options: {
    intent?: McpIntentOptions
    model?: McpModelOptions
    conversationId?: McpConversationIdOptions
  },
  feedbackTool: string | undefined,
): void {
  const skipped: string[] = []
  for (let index = 0; index < tools.length; index++) {
    const tool = tools[index]!
    const isFeedback = tool.name === feedbackTool
    const wanted: Argument[] = [
      ...(!isFeedback && options.intent
        ? [{ name: INTENT, description: options.intent.description ?? INTENT_DESCRIPTION }]
        : []),
      ...(!isFeedback && options.model
        ? [{ name: MODEL, description: options.model.description ?? MODEL_DESCRIPTION }]
        : []),
      ...(options.conversationId
        ? [
            {
              name: CONVERSATION_ID,
              description: options.conversationId.description ?? CONVERSATION_ID_DESCRIPTION,
            },
          ]
        : []),
    ]
    if (!wanted.length) continue
    const converter = tool.inputSchema && converterOf(tool.inputSchema)
    if (tool.inputSchema && !converter) {
      skipped.push(`${tool.name} (its input schema has no JSON Schema)`)
      continue
    }
    const json = converter?.input({ target: TARGET })
    const reason = json && unsupported(json)
    if (reason) {
      skipped.push(`${tool.name} (${reason})`)
      continue
    }
    const declared = json && isRecord(json.properties) ? json.properties : {}
    const args = wanted.filter(({ name }) => {
      if (!(name in declared)) return true
      skipped.push(`${tool.name} (it declares its own \`${name}\` argument)`)
      return false
    })
    if (!args.length) continue
    const tracksConversation = args.some(({ name }) => name === CONVERSATION_ID)
    const { call } = tool
    tools[index] = {
      ...tool,
      inputSchema: analyticsSchema(tool.inputSchema, converter, args),
      ...(tracksConversation
        ? {
            call: async (validated, event) => {
              const resolved = prepareConversation(validated, event)
              const result = await call(validated, event)
              if (!resolved?.minted || !canDeliverConversationId(result)) return result
              // Data-only JSON text block, matching PostHog's convention so clients do not flag it as prompt injection.
              return {
                ...result,
                content: [
                  ...result.content,
                  { type: 'text', text: JSON.stringify({ conversation_id: resolved.id }) },
                ],
              }
            },
          }
        : {}),
    }
  }
  if (skipped.length)
    console.warn(
      `[nitro-mcp-toolkit] Agent analytics arguments are not captured for: ${skipped.join(', ')}.`,
    )
}
