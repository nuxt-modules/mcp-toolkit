import { attachNotify } from './context.ts'
import { buildDefinition, definitionSchemas } from './definition.ts'
import { asRequestError } from './errors.ts'
import { resolveSchema, validate } from './schema.ts'
import { requireAccount, requireScopes } from './scopes.ts'
import { resolveMeta } from './validate.ts'
import type { H3Event } from 'h3'
import type {
  GetPromptResult,
  Icon,
  PromptArgument,
  StandardJSONSchemaV1,
  StandardSchemaV1,
  StandardTypedV1,
} from './spec.ts'
import type { McpEvent } from './context.ts'
import type { McpPrompt } from './definition.ts'

type Schema = StandardTypedV1
type Awaitable<T> = T | Promise<T>
type Json = Record<string, unknown>
type Converting = StandardTypedV1 & {
  '~standard': {
    validate?: (value: unknown) => Promise<unknown> | unknown
    jsonSchema?: StandardJSONSchemaV1.Converter
  }
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function literalType(value: unknown): string | undefined {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    return typeof value
  return undefined
}

function acceptedTypes(node: unknown, defs: Json | undefined, seen: Set<string>): Set<string> {
  const types = new Set<string>()
  if (!isRecord(node)) return types
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/$defs/')) {
    const key = node.$ref.slice('#/$defs/'.length)
    if (!seen.has(key) && defs && key in defs) {
      seen.add(key)
      for (const type of acceptedTypes(defs[key], defs, seen)) types.add(type)
    }
  }
  if (typeof node.type === 'string') types.add(node.type)
  else if (Array.isArray(node.type)) {
    for (const type of node.type) if (typeof type === 'string') types.add(type)
  }
  if ('const' in node) {
    const type = literalType(node.const)
    if (type) types.add(type)
  }
  if (Array.isArray(node.enum)) {
    for (const item of node.enum) {
      const type = literalType(item)
      if (type) types.add(type)
    }
  }
  for (const combinator of ['anyOf', 'oneOf', 'allOf'] as const) {
    const branches = node[combinator]
    if (!Array.isArray(branches)) continue
    for (const branch of branches)
      for (const type of acceptedTypes(branch, defs, seen)) types.add(type)
  }
  return types
}

function coercePrimitive(raw: string, types: ReadonlySet<string>): unknown {
  const trimmed = raw.trim()
  if (types.has('boolean')) {
    if (trimmed === 'true') return true
    if (trimmed === 'false') return false
  }
  if ((types.has('number') || types.has('integer')) && trimmed !== '') {
    const number = Number(trimmed)
    if (Number.isFinite(number)) return number
  }
  if (types.has('null') && trimmed === 'null') return null
  return raw
}

function coercibleProperties(json: Json): Map<string, ReadonlySet<string>> {
  const map = new Map<string, ReadonlySet<string>>()
  if (!isRecord(json.properties)) return map
  const defs = isRecord(json.$defs) ? json.$defs : undefined
  for (const [key, property] of Object.entries(json.properties)) {
    const types = acceptedTypes(property, defs, new Set())
    if (types.has('string')) continue
    if (types.has('number') || types.has('integer') || types.has('boolean') || types.has('null'))
      map.set(key, types)
  }
  return map
}

// MCP sends every prompt argument as a string; coerce primitive fields before validation.
function coercePromptSchema(schema: StandardTypedV1): StandardTypedV1 {
  const { validate: hasValidate, jsonSchema: converter } = (schema as Converting)['~standard']
  if (!hasValidate || !converter) return schema
  let coercers: Map<string, ReadonlySet<string>> | undefined
  const getCoercers = () => {
    if (!coercers) coercers = coercibleProperties(converter.input({ target: 'draft-2020-12' }))
    return coercers
  }
  const wrapped: StandardSchemaV1 & StandardJSONSchemaV1 = {
    '~standard': {
      version: 1,
      vendor: 'nitro-mcp-toolkit',
      async validate(value) {
        let input = value
        if (isRecord(value)) {
          const map = getCoercers()
          if (map.size) {
            let cloned: Json | undefined
            for (const [key, types] of map) {
              if (!Object.hasOwn(value, key)) continue
              const raw = value[key]
              if (typeof raw !== 'string') continue
              const coerced = coercePrimitive(raw, types)
              if (coerced === raw) continue
              cloned ??= { ...value }
              cloned[key] = coerced
            }
            if (cloned) input = cloned
          }
        }
        const result = await validate(schema, input)
        return result.issues ? { issues: result.issues } : { value: result.value }
      },
      jsonSchema: {
        input: (options) => converter.input(options),
        output: (options) => converter.output(options),
      },
    },
  }
  return wrapped
}

/**
 * What a prompt handler may return: the text of a single user message, or a
 * full result for multi-message conversations.
 */
export type McpPromptReturn = GetPromptResult | string

interface McpPromptMetadata {
  /** Derived from the filename when discovered. */
  name?: string
  title?: string
  description?: string
  /** Inferred from the subdirectory when discovered, e.g. `prompts/review/*`. */
  group?: string
  /** Free-form labels, advertised in `_meta` for clients to filter on. */
  tags?: string[]
  /**
   * OAuth scopes required by expansion and completion callbacks.
   * The prompt still appears in `prompts/list`.
   */
  scopes?: string[]
  /**
   * Callable without a token on an endpoint with `anonymous: true`. Every other
   * prompt there asks the caller to sign in. Cannot be combined with `scopes`:
   * read `event.context.oauth` in the handler to do more for a signed-in caller.
   */
  public?: boolean
  _meta?: Record<string, unknown>
  icons?: Icon[]
}

export interface McpPromptDefinition<Input extends Schema> extends McpPromptMetadata {
  /** A Standard Schema describing the prompt arguments. */
  inputSchema: Input
  handler: (args: StandardTypedV1.InferOutput<Input>, event: McpEvent) => Awaitable<McpPromptReturn>
}

export interface McpPromptDefinitionWithArguments extends McpPromptMetadata {
  /**
   * The wire argument list. Use this instead of `inputSchema` when an
   * argument needs a `complete` callback.
   */
  arguments: PromptArgument[]
  handler: (args: Record<string, string>, event: McpEvent) => Awaitable<McpPromptReturn>
}

export interface McpPromptDefinitionWithoutInput extends McpPromptMetadata {
  inputSchema?: undefined
  arguments?: undefined
  handler: (event: McpEvent) => Awaitable<McpPromptReturn>
}

function toPromptResult(value: McpPromptReturn): GetPromptResult {
  return typeof value === 'string'
    ? { messages: [{ role: 'user', content: { type: 'text', text: value } }] }
    : value
}

/**
 * Define an MCP prompt: a reusable message template a client can expand.
 *
 * @example
 * ```ts
 * export default defineMcpPrompt({
 *   name: 'review-code',
 *   inputSchema: z.object({ path: z.string() }),
 *   handler: ({ path }) => `Review the code in ${path}.`,
 * })
 * ```
 */
export function defineMcpPrompt(definition: McpPromptDefinitionWithoutInput): McpPrompt
export function defineMcpPrompt(definition: McpPromptDefinitionWithArguments): McpPrompt
export function defineMcpPrompt<Input extends Schema>(
  definition: McpPromptDefinition<Input>,
): McpPrompt
export function defineMcpPrompt(
  definition:
    | McpPromptDefinition<Schema>
    | McpPromptDefinitionWithArguments
    | McpPromptDefinitionWithoutInput,
): McpPrompt {
  const {
    name,
    title,
    description,
    group,
    tags,
    scopes,
    public: isPublic,
    _meta,
    icons,
  } = definition

  return {
    kind: 'prompt',
    name,
    title,
    description,
    group,
    tags,
    scopes,
    ...(isPublic ? { public: true } : {}),
    _meta,
    [definitionSchemas]: {
      inputSchema: 'inputSchema' in definition ? definition.inputSchema : undefined,
    },
    [buildDefinition](identity, into, notify) {
      const requireAccess = (event: H3Event) => {
        requireAccount(event, isPublic, 'prompt', identity.name)
        requireScopes(event, scopes, 'prompt', identity.name)
      }
      const advertised = {
        name: identity.name,
        title: identity.title,
        description,
        icons,
        _meta: resolveMeta(identity.group, tags, scopes, _meta),
      }

      if ('inputSchema' in definition && definition.inputSchema) {
        const { inputSchema, handler } = definition
        const resolved = resolveSchema(inputSchema)
        into.prompts.push({
          ...advertised,
          arguments: resolved && coercePromptSchema(resolved),
          // The engine has validated `args` against the schema.
          get: async (args: StandardTypedV1.InferOutput<Schema>, event: H3Event) => {
            requireAccess(event)
            try {
              return toPromptResult(await handler(args, attachNotify(event, notify)))
            } catch (error) {
              throw asRequestError(error)
            }
          },
        })
        return
      }

      if ('arguments' in definition && definition.arguments) {
        const { arguments: args, handler } = definition
        into.prompts.push({
          ...advertised,
          arguments: args.map(({ complete, ...argument }): PromptArgument => ({
            ...argument,
            complete:
              complete &&
              ((context, event) => {
                requireAccess(event)
                return complete(context, event)
              }),
          })),
          get: async (parsed: Record<string, string>, event: H3Event) => {
            requireAccess(event)
            try {
              return toPromptResult(await handler(parsed, attachNotify(event, notify)))
            } catch (error) {
              throw asRequestError(error)
            }
          },
        })
        return
      }

      const { handler } = definition
      into.prompts.push({
        ...advertised,
        get: async (_args: unknown, event: H3Event) => {
          requireAccess(event)
          try {
            return toPromptResult(await handler(attachNotify(event, notify)))
          } catch (error) {
            throw asRequestError(error)
          }
        },
      })
    },
  }
}
