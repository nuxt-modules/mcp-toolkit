import type { H3Event } from 'h3'
import type {
  CacheHints,
  CallToolResult,
  CompleteCallback,
  GetPromptResult,
  Icon,
  InputRequiredResult,
  PromptArgument,
  ReadResourceResult,
  ResourceTemplateListCallback,
  StandardTypedV1,
  ToolAnnotations,
} from './spec.ts'
import type { McpExtensionResult } from './extension.ts'
import type { McpNotifier } from './context.ts'

interface McpCatalogEntry {
  name: string
  title?: string
  description?: string
  icons?: Icon[]
  _meta?: Record<string, unknown>
}

/**
 * A tool as an engine serves it. `call` already checks scopes, coerces the
 * handler's return and reports to observers; the engine validates `args`
 * against `inputSchema` and the result against `outputSchema`.
 *
 * @experimental Part of the engine contract.
 */
export interface McpCatalogTool extends McpCatalogEntry {
  inputSchema?: StandardTypedV1
  outputSchema?: StandardTypedV1
  annotations?: ToolAnnotations
  call(
    args: unknown,
    event: H3Event,
  ): Promise<CallToolResult | InputRequiredResult | McpExtensionResult>
}

/** @experimental Part of the engine contract. */
export interface McpCatalogResource extends McpCatalogEntry {
  uri: string
  mimeType?: string
  cache?: CacheHints
  read(uri: URL, event: H3Event): Promise<ReadResourceResult>
}

/** @experimental Part of the engine contract. */
export interface McpCatalogResourceTemplate extends McpCatalogEntry {
  uriTemplate: string
  mimeType?: string
  cache?: CacheHints
  list?: ResourceTemplateListCallback
  complete?: CompleteCallback
  read(uri: URL, variables: Record<string, string>, event: H3Event): Promise<ReadResourceResult>
}

/**
 * A prompt as an engine serves it. With a schema as `arguments`, the engine
 * validates them before `get`.
 *
 * @experimental Part of the engine contract.
 */
export interface McpCatalogPrompt extends McpCatalogEntry {
  arguments?: StandardTypedV1 | PromptArgument[]
  get(args: unknown, event: H3Event): Promise<GetPromptResult>
}

/**
 * Everything an endpoint serves, built once when the handler is created. Each
 * `defineMcp*` knows which list it belongs in, so a definition is built by
 * pushing itself.
 *
 * @experimental Part of the engine contract.
 */
export interface McpCatalog {
  tools: McpCatalogTool[]
  resources: McpCatalogResource[]
  resourceTemplates: McpCatalogResourceTemplate[]
  prompts: McpCatalogPrompt[]
}

/**
 * Key of the function that adds a definition to what an endpoint serves. Not
 * exported from the package, so a definition is data to everyone but
 * `createMcpHandler`; spreading a definition keeps it.
 *
 * @internal
 */
export const buildDefinition: unique symbol = Symbol.for('nitro-mcp-toolkit.build')

/** @internal */
export type McpDefinitionBuild = (
  identity: McpIdentity,
  into: McpCatalog,
  notify: McpNotifier,
) => void

/**
 * Where a definition was found, for definitions the module discovered on disk.
 */
export interface McpDefinitionSource {
  /** Path relative to the scanned directory, e.g. `tools/admin/purge.ts`. */
  file: string
  /** Subdirectory the file sits in — `admin` for `tools/admin/purge.ts`. */
  group?: string
}

/**
 * What a definition is registered under, as resolved by whoever collected it.
 * Discovery derives all three from the file, so a definition that states any of
 * them itself always wins.
 */
export interface McpIdentity {
  name: string
  title?: string
  group?: string
}

/**
 * A definition as returned by the `defineMcp*` helpers: its schema generics are
 * erased so definitions can be collected in one array, while it keeps enough
 * metadata to be listed without serving a request.
 */
export interface McpDefinition {
  readonly kind: 'tool' | 'resource' | 'prompt'
  /** Absent when the definition is named by the file it was discovered in. */
  readonly name?: string
  readonly title?: string
  readonly description?: string
  /** Declared, or the subdirectory a discovered definition sits in. */
  readonly group?: string
  /** Free-form labels, advertised in `_meta` for clients to filter on. */
  readonly tags?: string[]
  /** OAuth scopes the access token must all carry to reach this definition. */
  readonly scopes?: string[]
  readonly _meta?: Record<string, unknown>
  /** Set for discovered definitions; absent for hand-written ones. */
  readonly source?: McpDefinitionSource
  /** @internal */
  readonly [buildDefinition]: McpDefinitionBuild
}

/**
 * What a handler serves, flattened to plain JSON so a catalog route can return
 * it as-is. Filter it with `Array.filter`: every field is a plain value.
 */
export interface McpDefinitionSummary {
  kind: McpDefinition['kind']
  name: string
  title?: string
  description?: string
  group?: string
  tags?: string[]
  /** OAuth scopes required to reach it, when it declared any. */
  scopes?: string[]
  /** Resources only: the URI read, or the pattern a template answers. */
  uri?: string
  /** Path relative to the scanned directory, for discovered definitions. */
  file?: string
}

export interface McpTool extends McpDefinition {
  readonly kind: 'tool'
}

export interface McpResource extends McpDefinition {
  readonly kind: 'resource'
  /**
   * The URI clients read, or the pattern the definition answers when it
   * declared a `uriTemplate` — e.g. `docs://{slug}`.
   */
  readonly uri: string
}

export interface McpPrompt extends McpDefinition {
  readonly kind: 'prompt'
}
