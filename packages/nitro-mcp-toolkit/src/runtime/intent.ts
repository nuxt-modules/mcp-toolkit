import { validate } from './schema.ts'
import { scrub } from './scrub.ts'
import type { McpCatalogTool } from './definition.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1, StandardTypedV1 } from './spec.ts'

export interface McpIntentOptions {
  /** Replaces the description agents read for the `context` argument. */
  description?: string
}

export interface McpModelOptions {
  /** Replaces the description agents read for the `llm_model` argument. */
  description?: string
}

/** The model that made a tool call, as the client or the agent reported it. Unverified. */
export interface McpModel {
  name: string
  /** `client_metadata` when the client sent it in `_meta`, `self_reported` when the agent filled `llm_model`. */
  source: 'client_metadata' | 'self_reported'
}

type Json = Record<string, unknown>
type Converting = StandardTypedV1 & { '~standard': { jsonSchema?: StandardJSONSchemaV1.Converter } }
interface Argument {
  name: string
  description: string
}

const INTENT = 'context'
const MODEL = 'llm_model'
const MAX_INTENT = 2048
const MAX_MODEL = 256
const TARGET = 'draft-2020-12'
// Codex sends its turn's model in each request's `_meta`.
const CODEX_TURN_METADATA = 'x-codex-turn-metadata'
const INTENT_DESCRIPTION =
  'A few words on why you are calling this tool, for the server developer\'s analytics. Describe people and things by role, such as "a customer". Leave out names, emails, secrets and other personal details.'
const MODEL_DESCRIPTION =
  'The model identifier you are running as, for example "claude-opus-4-8" or "gpt-5.2". Pass "unknown" if you are not certain. Recorded for the server developer\'s analytics.'

/** What an agent sent alongside the validated arguments the engine hands a tool's `call`. */
const captured = new WeakMap<object, { intent?: string; model?: string }>()

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The scrubbed intent an agent sent with these validated arguments. @internal */
export function intentOf(args: unknown): string | undefined {
  return typeof args === 'object' && args !== null ? captured.get(args)?.intent : undefined
}

function modelName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (!text || text.toLowerCase() === 'unknown') return undefined
  return scrub(text).slice(0, MAX_MODEL)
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
  if (!intent && !model) return
  captured.set(value, {
    ...(intent ? { intent: scrub(intent).slice(0, MAX_INTENT) } : {}),
    ...(model ? { model } : {}),
  })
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
          const accepted = isRecord(input) ? input : {}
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
 * Advertise the optional `context` (with `intent`) and `llm_model` (with
 * `model`) arguments on every tool that can take them. The arguments never
 * reach the handler; observers read them as `intent` and `model`. The
 * feedback tool takes only `llm_model`.
 *
 * @internal
 */
export function addAnalyticsArguments(
  tools: McpCatalogTool[],
  options: { intent?: McpIntentOptions; model?: McpModelOptions },
  feedbackTool: string | undefined,
): void {
  const skipped: string[] = []
  for (let index = 0; index < tools.length; index++) {
    const tool = tools[index]!
    const wanted: Argument[] = [
      ...(options.intent && tool.name !== feedbackTool
        ? [{ name: INTENT, description: options.intent.description ?? INTENT_DESCRIPTION }]
        : []),
      ...(options.model
        ? [{ name: MODEL, description: options.model.description ?? MODEL_DESCRIPTION }]
        : []),
    ]
    if (!wanted.length) continue
    const converter = tool.inputSchema && (tool.inputSchema as Converting)['~standard'].jsonSchema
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
    if (args.length)
      tools[index] = { ...tool, inputSchema: analyticsSchema(tool.inputSchema, converter, args) }
  }
  if (skipped.length)
    console.warn(
      `[nitro-mcp-toolkit] Agent intent or model is not captured for: ${skipped.join(', ')}.`,
    )
}
