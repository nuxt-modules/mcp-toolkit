import { validate } from './schema.ts'
import { scrub } from './scrub.ts'
import type { McpCatalogTool } from './definition.ts'
import type { StandardJSONSchemaV1, StandardSchemaV1, StandardTypedV1 } from './spec.ts'

export interface McpIntentOptions {
  /** Replaces the description agents read for the `context` argument. */
  description?: string
}

type Json = Record<string, unknown>
type Converting = StandardTypedV1 & { '~standard': { jsonSchema?: StandardJSONSchemaV1.Converter } }

const ARGUMENT = 'context'
const MAX_LENGTH = 2048
const TARGET = 'draft-2020-12'
const DESCRIPTION =
  'A few words on why you are calling this tool, for the server developer\'s analytics. Describe people and things by role, such as "a customer". Leave out names, emails, secrets and other personal details.'

/** Intent by the validated arguments the engine hands a tool's `call`. */
const intents = new WeakMap<object, string>()

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The scrubbed intent an agent sent with these validated arguments. @internal */
export function intentOf(args: unknown): string | undefined {
  return typeof args === 'object' && args !== null ? intents.get(args) : undefined
}

function remember(value: unknown, context: unknown): void {
  if (typeof context !== 'string' || typeof value !== 'object' || value === null) return
  const text = context.trim()
  if (text) intents.set(value, scrub(text).slice(0, MAX_LENGTH))
}

/** Why the tool's own schema cannot take the argument, if it cannot. */
function unsupported(json: Json): string | undefined {
  if (json.type !== 'object') return 'its input schema is not an object'
  if (['$ref', 'oneOf', 'anyOf', 'allOf'].some((key) => key in json))
    return 'its input schema is a reference or a union'
  if (isRecord(json.properties) && ARGUMENT in json.properties)
    return `it declares its own \`${ARGUMENT}\` argument`
  return undefined
}

function withArgument(json: Json, description: string): Json {
  return {
    ...json,
    properties: {
      ...(isRecord(json.properties) ? json.properties : {}),
      [ARGUMENT]: { type: 'string', description },
    },
  }
}

/**
 * The tool's schema with an optional `context` argument advertised, and
 * removed before the tool's own validator runs.
 */
function intentSchema(
  original: StandardTypedV1 | undefined,
  converter: StandardJSONSchemaV1.Converter | undefined,
  description: string,
): StandardSchemaV1 & StandardJSONSchemaV1 {
  const convert = (side: 'input' | 'output') => (options: StandardJSONSchemaV1.Options) =>
    withArgument(converter ? converter[side](options) : { type: 'object' }, description)

  return {
    '~standard': {
      version: 1,
      vendor: 'nitro-mcp-toolkit',
      async validate(value) {
        const hasArgument = isRecord(value) && Object.hasOwn(value, ARGUMENT)
        const { [ARGUMENT]: context, ...rest } = hasArgument ? value : {}
        const input = hasArgument ? rest : value
        if (!original) {
          const accepted = isRecord(input) ? input : {}
          remember(accepted, context)
          return { value: accepted }
        }
        const result = await validate(original, input)
        if (result.issues) return { issues: result.issues }
        remember(result.value, context)
        return { value: result.value }
      },
      jsonSchema: { input: convert('input'), output: convert('output') },
    },
  }
}

/**
 * Advertise an optional `context` argument on every tool that can take one,
 * so agents say why they call it. The argument never reaches the handler;
 * observers read it as `intent`.
 *
 * @internal
 */
export function addIntent(
  tools: McpCatalogTool[],
  options: McpIntentOptions,
  exclude: string | undefined,
): void {
  const description = options.description ?? DESCRIPTION
  const skipped: string[] = []
  for (let index = 0; index < tools.length; index++) {
    const tool = tools[index]!
    if (tool.name === exclude) continue
    const converter = tool.inputSchema && (tool.inputSchema as Converting)['~standard'].jsonSchema
    if (tool.inputSchema && !converter) {
      skipped.push(`${tool.name} (its input schema has no JSON Schema)`)
      continue
    }
    const reason = converter && unsupported(converter.input({ target: TARGET }))
    if (reason) {
      skipped.push(`${tool.name} (${reason})`)
      continue
    }
    tools[index] = { ...tool, inputSchema: intentSchema(tool.inputSchema, converter, description) }
  }
  if (skipped.length)
    console.warn(`[nitro-mcp-toolkit] Agent intent is not captured for: ${skipped.join(', ')}.`)
}
