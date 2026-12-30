import { attachNotify } from './context.ts'
import { buildDefinition, definitionSchemas } from './definition.ts'
import { asProtocolError, mcpErrors } from './errors.ts'
import { isExtensionResult } from './extension.ts'
import {
  isExplicitResult,
  isInputRequired,
  toCallToolResult,
  toErrorResult,
  toolResult,
} from './results.ts'
import { describeIssues, resolveSchema, validate } from './schema.ts'
import { requireScopes, signInResult } from './scopes.ts'
import { resolveMeta } from './validate.ts'
import type { H3Event } from 'h3'
import type {
  CallToolResult,
  Icon,
  InputRequiredResult,
  StandardTypedV1,
  ToolAnnotations,
} from './spec.ts'
import type { McpEvent } from './context.ts'
import type { McpTool } from './definition.ts'
import type { McpExtensionResult } from './extension.ts'
import type { McpToolResult, McpToolValue } from './results.ts'

type Schema = StandardTypedV1
type Awaitable<T> = T | Promise<T>
type ReadonlyResult<T> = T extends (...args: never[]) => unknown
  ? T
  : { readonly [K in keyof T]: ReadonlyResult<T[K]> }

/**
 * What a tool handler may return: the shape described by `outputSchema` when
 * one is declared, any plain value otherwise. Use `toolResult` for a full
 * protocol envelope alongside an output schema.
 */
export type McpToolReturn<Output extends Schema | undefined> =
  | (Output extends Schema ? McpToolResult<StandardTypedV1.InferInput<Output>> : McpToolResult)
  | InputRequiredResult
  | McpExtensionResult
  | (Output extends Schema ? StandardTypedV1.InferInput<Output> : McpToolValue | CallToolResult)

interface McpToolMetadata {
  /** Identifier the client calls. Derived from the filename when discovered. */
  name?: string
  /** Human-readable name shown in clients. */
  title?: string
  description?: string
  /** Inferred from the subdirectory when discovered, e.g. `tools/admin/*`. */
  group?: string
  /** Free-form labels, advertised in `_meta` for clients to filter on. */
  tags?: string[]
  /**
   * OAuth scopes the access token must all carry to call this tool. The tool
   * still appears in `tools/list`; a call without them is refused.
   *
   * @example
   * ```ts
   * defineMcpTool({ scopes: ['todos:write'], handler: … })
   * ```
   */
  scopes?: string[]
  /**
   * Callable without a token on an endpoint with `anonymous: true`. Every other
   * tool there asks the caller to sign in. Cannot be combined with `scopes`:
   * read `event.context.oauth` in the handler to do more for a signed-in caller.
   */
  public?: boolean
  /**
   * Whether this request's caller has this tool. When it returns `false`, the
   * tool is missing from their `tools/list` and calling it answers `Tool not
   * found`. Runs after authentication, so `event.context.oauth` is set.
   *
   * @example
   * ```ts
   * defineMcpTool({ enabled: (event) => event.context.oauth?.role === 'admin', handler: … })
   * ```
   */
  enabled?: (event: H3Event) => Awaitable<boolean>
  _meta?: Record<string, unknown>
  annotations?: ToolAnnotations
  icons?: Icon[]
}

export interface McpToolDefinition<
  Input extends Schema,
  Output extends Schema | undefined = undefined,
> extends McpToolMetadata {
  /** A Standard Schema (Zod, Valibot, ArkType) describing the arguments. */
  inputSchema: Input
  /** Declaring one narrows the handler's return type and validates it. */
  outputSchema?: Output
  handler: (
    args: StandardTypedV1.InferOutput<Input>,
    event: McpEvent,
  ) => Awaitable<McpToolReturn<Output>>
}

export interface McpToolDefinitionWithoutInput<
  Output extends Schema | undefined = undefined,
> extends McpToolMetadata {
  inputSchema?: undefined
  outputSchema?: Output
  handler: (event: McpEvent) => Awaitable<McpToolReturn<Output>>
}

/** A tool call that settled into a result, as the `mcp:tool:called` Nitro hook receives it. */
export interface McpToolCall {
  name: string
  /** What the client receives. A thrown error has already become an `isError` result. */
  result: CallToolResult | InputRequiredResult
  durationMs: number
  /** UTF-8 bytes of `result` serialized as JSON. */
  responseBytes?: number
  /** `responseBytes / 4` rounded up: an estimate, not a token count. */
  estimatedResponseTokens?: number
  event: H3Event
}

async function settle(
  run: () => Awaitable<unknown>,
  hasOutputSchema: boolean,
  name: string,
): Promise<CallToolResult | InputRequiredResult | McpExtensionResult> {
  try {
    const result = await run()
    return isInputRequired(result) || isExtensionResult(result)
      ? result
      : toCallToolResult(result, hasOutputSchema)
  } catch (error) {
    if (asProtocolError(error)) throw error
    return toErrorResult(error, name)
  }
}

/**
 * Checked here rather than left to the engine, so every engine refuses a
 * non-conforming result with the same error and observers see it fail. Returns
 * the return with its structured content replaced by the schema's output, so
 * defaults and transforms reach the client and the generated text.
 */
async function checkOutput(schema: Schema, value: unknown, name: string): Promise<unknown> {
  if (isInputRequired(value) || isExtensionResult(value)) return value
  const explicit = isExplicitResult(value) ? value.result : undefined
  if (explicit?.isError) return value
  const structured = explicit ? explicit.structuredContent : value
  if (structured === undefined) {
    throw mcpErrors.OUTPUT_SCHEMA_MISMATCH({ tool: name })
  }
  const { value: parsed, issues } = await validate(schema, structured)
  if (issues) {
    throw mcpErrors.OUTPUT_SCHEMA_MISMATCH({ tool: name, issues: describeIssues(issues) })
  }
  return explicit ? toolResult({ ...explicit, structuredContent: parsed }) : parsed
}

/**
 * Define an MCP tool: a function an AI client can call.
 *
 * @example
 * ```ts
 * export default defineMcpTool({
 *   name: 'get-user',
 *   description: 'Fetch a user by id',
 *   inputSchema: z.object({ id: z.string() }),
 *   outputSchema: z.object({ name: z.string() }),
 *   handler: async ({ id }, event) => getUser(id, event),
 * })
 * ```
 */
export function defineMcpTool<
  Output extends Schema,
  const Result extends ReadonlyResult<McpToolReturn<Output>>,
>(
  definition: Omit<McpToolDefinitionWithoutInput<Output>, 'handler'> & {
    outputSchema: Output
    handler: (event: McpEvent) => Awaitable<Result>
  },
): McpTool
export function defineMcpTool<
  Input extends Schema,
  Output extends Schema,
  const Result extends ReadonlyResult<McpToolReturn<Output>>,
>(
  definition: Omit<McpToolDefinition<Input, Output>, 'handler'> & {
    outputSchema: Output
    handler: (args: StandardTypedV1.InferOutput<Input>, event: McpEvent) => Awaitable<Result>
  },
): McpTool
export function defineMcpTool<Output extends Schema | undefined = undefined>(
  definition: McpToolDefinitionWithoutInput<Output>,
): McpTool
export function defineMcpTool<Input extends Schema, Output extends Schema | undefined = undefined>(
  definition: McpToolDefinition<Input, Output>,
): McpTool
export function defineMcpTool(
  definition:
    | McpToolDefinition<Schema, Schema | undefined>
    | McpToolDefinitionWithoutInput<Schema | undefined>,
): McpTool {
  const {
    name,
    title,
    description,
    group,
    tags,
    scopes,
    public: isPublic,
    enabled,
    _meta,
    annotations,
    icons,
    outputSchema,
  } = definition
  const hasOutputSchema = outputSchema !== undefined

  return {
    kind: 'tool',
    name,
    title,
    description,
    group,
    tags,
    scopes,
    ...(isPublic ? { public: true } : {}),
    _meta,
    [definitionSchemas]: { inputSchema: definition.inputSchema, outputSchema },
    [buildDefinition](identity, into, notify) {
      const advertised = {
        name: identity.name,
        title: identity.title,
        description,
        outputSchema: resolveSchema(outputSchema),
        annotations,
        icons,
        _meta: resolveMeta(identity.group, tags, scopes, _meta),
        ...(enabled ? { enabled: async (event: H3Event) => enabled(event) } : {}),
      }

      const run = async (event: H3Event, invoke: (event: McpEvent) => Awaitable<unknown>) => {
        const signIn = signInResult(event, isPublic, scopes, identity.name)
        if (signIn) return signIn
        return settle(
          async () => {
            requireScopes(event, scopes, 'tool', identity.name)
            const value = await invoke(attachNotify(event, notify))
            return outputSchema ? checkOutput(outputSchema, value, identity.name) : value
          },
          hasOutputSchema,
          identity.name,
        )
      }

      if (definition.inputSchema) {
        const { inputSchema, handler } = definition
        into.tools.push({
          ...advertised,
          inputSchema: resolveSchema(inputSchema),
          // The engine has validated `args` against `inputSchema`.
          call: (args: StandardTypedV1.InferOutput<Schema>, event) =>
            run(event, (mcpEvent) => handler(args, mcpEvent)),
        })
        return
      }

      const { handler } = definition
      into.tools.push({ ...advertised, call: (_args, event) => run(event, handler) })
    },
  }
}
