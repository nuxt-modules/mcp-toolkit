import { isRecord } from '../runtime/errors.ts'
import { EVENTS_EXTENSION } from '../runtime/events.ts'
import { textOf } from './helpers.ts'
import { createFetchRpc, McpRpcError } from './rpc.ts'
import type { CallToolResult, GetPromptResult, ToolAnnotations } from '../runtime/index.ts'
import type { McpFetchHandler } from './client.ts'
import type { McpListedEvent } from './events.ts'

const encoder = new TextEncoder()
const DEFAULT_MAX_DESCRIPTION_LENGTH = 300
const INVALID_PARAMS = -32602

export type McpAuditSeverity = 'error' | 'warning'

export type McpAuditRule =
  | 'catalog-bytes-exceeded'
  | 'catalog-tokens-exceeded'
  | 'missing-description'
  | 'description-too-long'
  | 'undocumented-parameter'
  | 'missing-annotations'
  | 'invalid-input-schema-root'
  | 'unreferenced-defs'
  | 'invalid-input-example'
  | 'input-example-failed'
  | 'prompt-render-failed'
  | 'unknown-prompt-tool-ref'
  | 'event-missing-delivery'
  | 'loose-event-input-schema'

export interface McpAuditIssue {
  rule: McpAuditRule
  severity: McpAuditSeverity
  /** Tool, prompt, or event name, or `'catalog'` for server-wide budget issues. */
  target: string
  message: string
}

export interface McpAuditToolMetrics {
  name: string
  bytes: number
  estimatedTokens: number
}

export interface McpAuditEventMetrics {
  name: string
  delivery: Array<'poll' | 'push' | 'webhook'>
}

export interface McpAuditReport {
  /** `true` when there are no `error`-severity issues (or no issues at all when `strict: true`). */
  ok: boolean
  issues: McpAuditIssue[]
  catalog: {
    toolCount: number
    promptCount: number
    eventCount: number
    toolsListBytes: number
    estimatedTokens: number
    tools: McpAuditToolMetrics[]
    events: McpAuditEventMetrics[]
  }
  examples: {
    found: number
    executed: number
    passed: number
    failed: number
  }
}

export interface AuditMcpHandlerOptions {
  /** Protocol revision to audit against. @default 'modern' */
  era?: 'modern' | 'legacy'
  /** Request URL. @default 'http://localhost/mcp' */
  url?: string
  /** Extra headers on every request, such as `Authorization` or `X-MCP-Tools`. */
  headers?: Record<string, string>
  /** Maximum UTF-8 byte size for the `tools/list` payload. */
  maxCatalogBytes?: number
  /** Maximum estimated tokens (`Math.ceil(bytes / 4)`) for the `tools/list` payload. */
  maxCatalogTokens?: number
  /** Maximum character length for a tool description before warning. @default 300 */
  maxDescriptionLength?: number
  /**
   * Execute tool input examples (`inputSchema.examples` and `_meta.inputExamples`)
   * against the handler and fail when a call returns `isError` or a protocol error.
   * Pass `'read-only'` to run examples only on tools annotated with `readOnlyHint: true`.
   *
   * @default false
   */
  executeExamples?: boolean | 'read-only'
  /**
   * Arguments passed to `prompts/get` when rendering prompts to validate tool references,
   * keyed by prompt name. Prompts without an entry use placeholder strings for required args.
   */
  promptArguments?: Record<string, Record<string, string>>
  /** Treat warnings as failures so `report.ok` is `true` only when `issues` is empty. @default false */
  strict?: boolean
}

interface ListedTool {
  name: string
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  annotations?: ToolAnnotations
  _meta?: Record<string, unknown>
}

interface ListedPrompt {
  name: string
  description?: string
  arguments?: Array<{ name: string; required?: boolean }>
  _meta?: Record<string, unknown>
}

function byteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).byteLength
}

function estimateTokens(bytes: number): number {
  return Math.ceil(bytes / 4)
}

const BEHAVIORAL_HINTS = [
  'readOnlyHint',
  'destructiveHint',
  'idempotentHint',
  'openWorldHint',
] as const

function hasBehavioralAnnotation(annotations: ToolAnnotations | undefined): boolean {
  return BEHAVIORAL_HINTS.some((hint) => typeof annotations?.[hint] === 'boolean')
}

function decodePointerSegment(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~')
}

function parseLocalDefRef(
  ref: string,
): { bucket: '$defs' | 'definitions'; key: string } | undefined {
  const match = /^#\/(\$defs|definitions)\/([^/]+)$/.exec(ref)
  if (!match) return undefined
  return {
    bucket: match[1] as '$defs' | 'definitions',
    key: decodePointerSegment(match[2]!),
  }
}

function resolveLocalDef(
  root: Record<string, unknown>,
  ref: string,
): Record<string, unknown> | undefined {
  const parsed = parseLocalDefRef(ref)
  if (!parsed) return undefined
  const defs = root[parsed.bucket]
  if (!isRecord(defs)) return undefined
  const target = defs[parsed.key]
  return isRecord(target) ? target : undefined
}

function collectRefs(node: unknown, out: Set<string>, skipTopLevelDefs = false): void {
  if (Array.isArray(node)) {
    for (const item of node) collectRefs(item, out)
    return
  }
  if (!isRecord(node)) return
  if (typeof node.$ref === 'string') out.add(node.$ref)
  for (const [key, value] of Object.entries(node)) {
    if (skipTopLevelDefs && (key === '$defs' || key === 'definitions')) continue
    collectRefs(value, out)
  }
}

function findUnreferencedDefs(schema: Record<string, unknown>): string[] {
  const buckets: Array<'$defs' | 'definitions'> = ['$defs', 'definitions']
  const declared = new Map<'$defs' | 'definitions', Record<string, unknown>>()
  for (const bucket of buckets) {
    const value = schema[bucket]
    if (isRecord(value) && Object.keys(value).length > 0) declared.set(bucket, value)
  }
  if (declared.size === 0) return []

  const directRefs = new Set<string>()
  collectRefs(schema, directRefs, true)

  const reachable = new Set<string>()
  const queue: Array<{ bucket: '$defs' | 'definitions'; key: string }> = []

  const enqueue = (ref: string) => {
    const parsed = parseLocalDefRef(ref)
    if (!parsed) return
    const id = `${parsed.bucket}/${parsed.key}`
    if (reachable.has(id)) return
    reachable.add(id)
    queue.push(parsed)
  }

  for (const ref of directRefs) enqueue(ref)

  while (queue.length > 0) {
    const { bucket, key } = queue.shift()!
    const target = declared.get(bucket)?.[key]
    if (!target) continue
    const nested = new Set<string>()
    collectRefs(target, nested)
    for (const ref of nested) enqueue(ref)
  }

  const unused: string[] = []
  for (const [bucket, defs] of declared) {
    for (const key of Object.keys(defs)) {
      if (!reachable.has(`${bucket}/${key}`)) unused.push(key)
    }
  }
  return unused
}

function hasDescription(prop: Record<string, unknown>, root: Record<string, unknown>): boolean {
  if (typeof prop.description === 'string' && prop.description.trim() !== '') return true
  if (typeof prop.$ref === 'string') {
    const target = resolveLocalDef(root, prop.$ref)
    if (target && typeof target.description === 'string' && target.description.trim() !== '') {
      return true
    }
  }
  return false
}

function findUndocumentedParameters(
  schema: Record<string, unknown>,
  root: Record<string, unknown>,
  prefix = '',
): string[] {
  const missing: string[] = []
  if (!isRecord(schema.properties)) return missing

  for (const [name, rawProp] of Object.entries(schema.properties)) {
    const path = prefix ? `${prefix}.${name}` : name
    if (!isRecord(rawProp)) {
      missing.push(path)
      continue
    }
    if (!hasDescription(rawProp, root)) missing.push(path)
    if (isRecord(rawProp.properties)) {
      missing.push(...findUndocumentedParameters(rawProp, root, path))
    }
    if (isRecord(rawProp.items) && isRecord(rawProp.items.properties)) {
      missing.push(...findUndocumentedParameters(rawProp.items, root, `${path}[]`))
    }
  }

  return missing
}

const TOOL_REF_PATTERNS = [
  /`([a-zA-Z0-9][a-zA-Z0-9_.:/-]*)`\s+tool\b/g,
  /\btool\s+`([a-zA-Z0-9][a-zA-Z0-9_.:/-]*)`/gi,
  /\b(?:call|invoke)\s+(?:the\s+)?`([a-z0-9]+(?:[-_][a-z0-9]+)+)`/gi,
]

function extractToolReferences(text: string): string[] {
  const refs = new Set<string>()
  for (const pattern of TOOL_REF_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (match[1]) refs.add(match[1])
    }
  }
  return [...refs]
}

interface ToolExampleEntry {
  source: 'inputSchema.examples' | '_meta.inputExamples'
  index: number
  value: unknown
}

function collectToolExamples(tool: ListedTool): ToolExampleEntry[] {
  const list = (source: ToolExampleEntry['source'], values: unknown): ToolExampleEntry[] =>
    Array.isArray(values) ? values.map((value, index) => ({ source, index, value })) : []
  return [
    ...list('inputSchema.examples', isRecord(tool.inputSchema) && tool.inputSchema.examples),
    ...list('_meta.inputExamples', isRecord(tool._meta) && tool._meta.inputExamples),
  ]
}

/**
 * Audit an MCP handler's advertised catalog for hygiene, schema quality,
 * token budget, optional live input-example execution, and prompt tool
 * references. Runs directly in memory against `handler.fetch`.
 *
 * @example
 * ```ts
 * const report = await auditMcpHandler(handler, {
 *   maxCatalogTokens: 4000,
 *   executeExamples: 'read-only',
 * })
 * expect(report.ok).toBe(true)
 * ```
 */
export async function auditMcpHandler(
  handler: McpFetchHandler,
  options: AuditMcpHandlerOptions = {},
): Promise<McpAuditReport> {
  const {
    era = 'modern',
    url = 'http://localhost/mcp',
    headers,
    maxCatalogBytes,
    maxCatalogTokens,
    maxDescriptionLength = DEFAULT_MAX_DESCRIPTION_LENGTH,
    executeExamples = false,
    promptArguments,
    strict = false,
  } = options

  const rpc = createFetchRpc(handler, {
    era,
    url,
    headers,
    capabilities: { extensions: { [EVENTS_EXTENSION]: {} } },
  })
  const issues: McpAuditIssue[] = []
  const examples = { found: 0, executed: 0, passed: 0, failed: 0 }

  try {
    const tools = await rpc.listAll<ListedTool>('tools/list', 'tools')
    const prompts = await rpc.listAll<ListedPrompt>('prompts/list', 'prompts')
    const events =
      era === 'modern' ? await rpc.listAll<McpListedEvent>('events/list', 'events') : []

    const toolsListBytes = byteLength({ tools })
    const estimatedTokens = estimateTokens(toolsListBytes)
    const toolMetrics: McpAuditToolMetrics[] = tools.map((tool) => {
      const bytes = byteLength(tool)
      return { name: tool.name, bytes, estimatedTokens: estimateTokens(bytes) }
    })

    if (maxCatalogBytes !== undefined && toolsListBytes > maxCatalogBytes) {
      issues.push({
        rule: 'catalog-bytes-exceeded',
        severity: 'error',
        target: 'catalog',
        message: `tools/list payload is ${toolsListBytes} bytes, exceeding the ${maxCatalogBytes}-byte budget.`,
      })
    }

    if (maxCatalogTokens !== undefined && estimatedTokens > maxCatalogTokens) {
      issues.push({
        rule: 'catalog-tokens-exceeded',
        severity: 'error',
        target: 'catalog',
        message: `tools/list payload is estimated at ${estimatedTokens} tokens, exceeding the ${maxCatalogTokens}-token budget.`,
      })
    }

    const toolNames = new Set(tools.map((tool) => tool.name))

    for (const tool of tools) {
      const description = tool.description?.trim() ?? ''
      if (description.length === 0) {
        issues.push({
          rule: 'missing-description',
          severity: 'warning',
          target: tool.name,
          message: `Tool "${tool.name}" has no description.`,
        })
      } else if (description.length > maxDescriptionLength) {
        issues.push({
          rule: 'description-too-long',
          severity: 'warning',
          target: tool.name,
          message: `Tool "${tool.name}" description is ${description.length} characters, exceeding the ${maxDescriptionLength}-character limit.`,
        })
      }

      if (!hasBehavioralAnnotation(tool.annotations)) {
        issues.push({
          rule: 'missing-annotations',
          severity: 'warning',
          target: tool.name,
          message: `Tool "${tool.name}" declares no behavioral annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint).`,
        })
      }

      if (!isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object') {
        issues.push({
          rule: 'invalid-input-schema-root',
          severity: 'error',
          target: tool.name,
          message: `Tool "${tool.name}" inputSchema must declare root type "object".`,
        })
      } else {
        for (const param of findUndocumentedParameters(tool.inputSchema, tool.inputSchema)) {
          issues.push({
            rule: 'undocumented-parameter',
            severity: 'warning',
            target: tool.name,
            message: `Tool "${tool.name}" parameter "${param}" has no description.`,
          })
        }
      }

      for (const key of ['inputSchema', 'outputSchema'] as const) {
        const schema = tool[key]
        if (!isRecord(schema) || (key === 'inputSchema' && schema.type !== 'object')) continue
        const unused = findUnreferencedDefs(schema)
        if (unused.length > 0) {
          issues.push({
            rule: 'unreferenced-defs',
            severity: 'warning',
            target: tool.name,
            message: `Tool "${tool.name}" ${key} has unreferenced $defs: ${unused.join(', ')}.`,
          })
        }
      }

      const toolExamples = collectToolExamples(tool)
      const shouldExecute =
        executeExamples === true ||
        (executeExamples === 'read-only' && tool.annotations?.readOnlyHint === true)

      for (const entry of toolExamples) {
        examples.found++
        if (!isRecord(entry.value)) {
          issues.push({
            rule: 'invalid-input-example',
            severity: 'error',
            target: tool.name,
            message: `Tool "${tool.name}" ${entry.source}[${entry.index}] must be a JSON object.`,
          })
          if (shouldExecute) examples.failed++
          continue
        }

        if (!shouldExecute) continue

        examples.executed++
        try {
          const result = await rpc.call<CallToolResult>('tools/call', {
            name: tool.name,
            arguments: entry.value,
          })
          if (result.isError) {
            examples.failed++
            const detail = textOf(result)
            issues.push({
              rule: 'input-example-failed',
              severity: 'error',
              target: tool.name,
              message: `Tool "${tool.name}" ${entry.source}[${entry.index}] returned an error${detail ? `: ${detail}` : '.'}`,
            })
          } else {
            examples.passed++
          }
        } catch (error) {
          examples.failed++
          const detail = error instanceof Error ? error.message : String(error)
          issues.push({
            rule: 'input-example-failed',
            severity: 'error',
            target: tool.name,
            message: `Tool "${tool.name}" ${entry.source}[${entry.index}] threw: ${detail}`,
          })
        }
      }
    }

    for (const prompt of prompts) {
      const refs = new Set<string>()
      if (isRecord(prompt._meta) && Array.isArray(prompt._meta.tools)) {
        for (const item of prompt._meta.tools) {
          if (typeof item === 'string' && item !== '') refs.add(item)
        }
      }
      if (typeof prompt.description === 'string') {
        for (const ref of extractToolReferences(prompt.description)) refs.add(ref)
      }

      const supplied = promptArguments?.[prompt.name]
      const args: Record<string, string> = { ...supplied }
      let usedSynthetic = false
      for (const arg of prompt.arguments ?? []) {
        if (arg.required && !(arg.name in args)) {
          args[arg.name] = 'example'
          usedSynthetic = true
        }
      }

      try {
        const rendered = await rpc.call<GetPromptResult>('prompts/get', {
          name: prompt.name,
          ...(Object.keys(args).length > 0 ? { arguments: args } : {}),
        })
        for (const ref of extractToolReferences(textOf(rendered))) refs.add(ref)
      } catch (error) {
        if (!(usedSynthetic && error instanceof McpRpcError && error.code === INVALID_PARAMS)) {
          const detail = error instanceof Error ? error.message : String(error)
          issues.push({
            rule: 'prompt-render-failed',
            severity: 'error',
            target: prompt.name,
            message: `Prompt "${prompt.name}" failed to render: ${detail}`,
          })
        }
      }

      for (const ref of refs) {
        if (!toolNames.has(ref)) {
          issues.push({
            rule: 'unknown-prompt-tool-ref',
            severity: 'error',
            target: prompt.name,
            message: `Prompt "${prompt.name}" references unknown tool "${ref}".`,
          })
        }
      }
    }

    const eventMetrics: McpAuditEventMetrics[] = []
    for (const evt of events) {
      const delivery = Array.isArray(evt.delivery) ? evt.delivery : []
      eventMetrics.push({ name: evt.name, delivery })

      const description = evt.description?.trim() ?? ''
      if (description.length === 0) {
        issues.push({
          rule: 'missing-description',
          severity: 'warning',
          target: evt.name,
          message: `Event "${evt.name}" has no description.`,
        })
      } else if (description.length > maxDescriptionLength) {
        issues.push({
          rule: 'description-too-long',
          severity: 'warning',
          target: evt.name,
          message: `Event "${evt.name}" description is ${description.length} characters, exceeding the ${maxDescriptionLength}-character limit.`,
        })
      }

      if (delivery.length === 0) {
        issues.push({
          rule: 'event-missing-delivery',
          severity: 'error',
          target: evt.name,
          message: `Event "${evt.name}" advertises no delivery mode (neither poll nor webhook).`,
        })
      }

      if (!isRecord(evt.inputSchema) || evt.inputSchema.type !== 'object') {
        issues.push({
          rule: 'invalid-input-schema-root',
          severity: 'error',
          target: evt.name,
          message: `Event "${evt.name}" inputSchema must declare root type "object".`,
        })
      } else {
        for (const param of findUndocumentedParameters(evt.inputSchema, evt.inputSchema)) {
          issues.push({
            rule: 'undocumented-parameter',
            severity: 'warning',
            target: evt.name,
            message: `Event "${evt.name}" parameter "${param}" has no description.`,
          })
        }
        if (
          isRecord(evt.inputSchema.properties) &&
          Object.keys(evt.inputSchema.properties).length > 0 &&
          evt.inputSchema.additionalProperties !== false
        ) {
          issues.push({
            rule: 'loose-event-input-schema',
            severity: 'warning',
            target: evt.name,
            message: `Event "${evt.name}" inputSchema allows unknown properties; use .strict() so misspelled filter keys fail fast instead of matching everything.`,
          })
        }
      }

      for (const key of ['inputSchema', 'payloadSchema'] as const) {
        const schema = evt[key]
        if (!isRecord(schema) || (key === 'inputSchema' && schema.type !== 'object')) continue
        const unused = findUnreferencedDefs(schema)
        if (unused.length > 0) {
          issues.push({
            rule: 'unreferenced-defs',
            severity: 'warning',
            target: evt.name,
            message: `Event "${evt.name}" ${key} has unreferenced $defs: ${unused.join(', ')}.`,
          })
        }
      }
    }

    const ok = strict ? issues.length === 0 : !issues.some((issue) => issue.severity === 'error')

    return {
      ok,
      issues,
      catalog: {
        toolCount: tools.length,
        promptCount: prompts.length,
        eventCount: events.length,
        toolsListBytes,
        estimatedTokens,
        tools: toolMetrics,
        events: eventMetrics,
      },
      examples,
    }
  } finally {
    await rpc.close()
  }
}
