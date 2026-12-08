import { createFetchRpc } from './rpc.ts'
import type {
  CallToolResult,
  StandardJSONSchemaV1,
  StandardSchemaV1,
  ToolAnnotations,
} from '../runtime/spec.ts'
import type { McpFetchHandler } from './client.ts'

export interface ToAiSdkToolsOptions {
  /** Protocol revision to speak to the handler. @default 'modern' */
  era?: 'modern' | 'legacy'
  /** Request URL. @default 'http://localhost/mcp' */
  url?: string
  /** Extra headers on every request, such as `Authorization` or `X-MCP-Tools`. */
  headers?: Record<string, string>
}

interface ListedTool {
  name: string
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: ToolAnnotations
  _meta?: Record<string, unknown>
}

type JsonObjectSchema = StandardSchemaV1<unknown, Record<string, unknown>> &
  StandardJSONSchemaV1<unknown, Record<string, unknown>>

/**
 * A dynamic tool entry structurally compatible with Vercel AI SDK's `ToolSet`
 * (`generateText`, `streamText`, and Evalite tasks) without depending on `ai`.
 */
export interface McpAiSdkTool {
  type: 'dynamic'
  title?: string
  description?: string
  inputSchema: JsonObjectSchema
  execute: (
    input: Record<string, unknown>,
    options?: { abortSignal?: AbortSignal },
  ) => Promise<CallToolResult>
  _meta?: Record<string, unknown>
}

export type McpAiSdkToolSet = Record<string, McpAiSdkTool>

function wrapInputSchema(rawSchema: Record<string, unknown> | undefined): JsonObjectSchema {
  const schema: Record<string, unknown> = {
    type: 'object',
    properties: {},
    ...rawSchema,
  }
  return {
    '~standard': {
      version: 1,
      vendor: 'nitro-mcp-toolkit',
      validate(value) {
        if (value === undefined || value === null) return { value: {} }
        if (typeof value !== 'object' || Array.isArray(value)) {
          return { issues: [{ message: 'Tool arguments must be a JSON object.' }] }
        }
        return { value: value as Record<string, unknown> }
      },
      jsonSchema: {
        input: () => schema,
        output: () => schema,
      },
    },
  }
}

/**
 * Bridge an in-memory `McpFetchHandler` directly into a Vercel AI SDK `ToolSet`
 * for `generateText`, `streamText`, or Evalite evaluations — no HTTP server or
 * `@ai-sdk/mcp` transport required.
 *
 * @example
 * ```ts
 * import { generateText, isStepCount } from 'ai'
 * import { toAiSdkTools } from '@nuxtjs/mcp-toolkit/testing'
 *
 * const tools = await toAiSdkTools(handler)
 * const result = await generateText({
 *   model,
 *   prompt: 'Greet Ada.',
 *   tools,
 *   stopWhen: isStepCount(3),
 * })
 * ```
 */
export async function toAiSdkTools(
  handler: McpFetchHandler,
  options: ToAiSdkToolsOptions = {},
): Promise<McpAiSdkToolSet> {
  const { era = 'modern', url = 'http://localhost/mcp', headers } = options
  const rpc = createFetchRpc(handler, { era, url, headers })
  const listed = await rpc.listAll<ListedTool>('tools/list', 'tools')
  const tools: McpAiSdkToolSet = Object.create(null)

  for (const tool of listed) {
    const title = tool.title ?? tool.annotations?.title
    tools[tool.name] = {
      type: 'dynamic',
      ...(title !== undefined ? { title } : {}),
      ...(tool.description !== undefined ? { description: tool.description } : {}),
      inputSchema: wrapInputSchema(tool.inputSchema),
      execute: (input, execOptions) =>
        rpc.call<CallToolResult>(
          'tools/call',
          { name: tool.name, arguments: input },
          execOptions?.abortSignal,
        ),
      ...(tool._meta !== undefined ? { _meta: tool._meta } : {}),
    }
  }

  return tools
}
