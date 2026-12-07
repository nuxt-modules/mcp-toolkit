import { attachNotify } from './context.ts'
import { buildDefinition, definitionSchemas } from './definition.ts'
import { asRequestError } from './errors.ts'
import { resolveSchema } from './schema.ts'
import { requireAccount, requireScopes } from './scopes.ts'
import { resolveMeta } from './validate.ts'
import type { H3Event } from 'h3'
import type { GetPromptResult, Icon, PromptArgument, StandardTypedV1 } from './spec.ts'
import type { McpEvent } from './context.ts'
import type { McpPrompt } from './definition.ts'

type Schema = StandardTypedV1
type Awaitable<T> = T | Promise<T>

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
        into.prompts.push({
          ...advertised,
          arguments: resolveSchema(inputSchema),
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
