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
  /** Whether this caller has the tool. Engines never call it: `selectTools` already applied it. */
  enabled?: (event: H3Event) => Promise<boolean>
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
 * An event type as the toolkit serves it. `authorize` and `poll` already check
 * scopes and the definition's `authorize`; the events core validates arguments
 * against `inputSchema` and each occurrence's `data` against `payloadSchema`.
 *
 * @experimental Part of the engine contract.
 */
export interface McpCatalogEvent extends McpCatalogEntry {
  inputSchema?: StandardTypedV1
  payloadSchema: StandardTypedV1
  /** Recommended delay before the next poll, in milliseconds, or a per-request resolver. */
  pollIntervalMs: number | ((args: unknown, event: H3Event) => number | Promise<number>)
  /** Throw when the caller may not subscribe with these arguments. */
  authorize(args: unknown, event: H3Event): Promise<void>
  /** Absent for an event type that only the application emits. */
  poll?(
    args: unknown,
    position: McpEventPosition,
    event: H3Event,
    method?: 'events/poll' | 'events/subscribe' | 'events/stream',
  ): Promise<McpEventCheckResult>
  /** Whether a subscription with these arguments receives an emitted occurrence. */
  match?(
    args: unknown,
    occurrence: McpEventOccurrence,
    subscriber: McpEventSubscriber,
  ): boolean | Promise<boolean>
  /** The `data` this subscriber receives, or `null` to skip the delivery. Not yet validated. */
  payload?(occurrence: McpEventOccurrence, subscriber: McpEventSubscriber): unknown
  /** Receive what the application emits, already validated against `payloadSchema`. */
  onEmit(listener: (occurrences: McpEventOccurrence[]) => Promise<void>): void
  /** Receive the subscriptions the application revokes. */
  onTerminate(listener: (revoked: McpEventRevocation) => Promise<void>): void
}

/** The webhook subscription a delivery is for, as `match` and `payload` receive it. */
export interface McpEventSubscriber<Args = unknown> {
  /** The subscription id, also sent as `X-MCP-Subscription-Id`. */
  id: string
  /** Who subscribed, the OAuth `sub` by default. */
  principal: string
  /** Event type name. */
  name: string
  arguments: Args
}

/** Which webhook subscriptions to end with `Forbidden`. */
export interface McpEventRevocation<Args = unknown> {
  /** The principal that subscribed, the OAuth `sub` by default. */
  principal: string
  /** Only the subscriptions whose arguments match. Without it, all of the principal's. */
  match?(args: Args): boolean | Promise<boolean>
}

/** Where a poll resumes, as the client sent it. */
export interface McpEventPosition {
  /** `null` starts from now: no events, only the cursor to resume from. */
  cursor: string | null
  /** At most this many events. */
  maxEvents: number
  /** Do not replay events older than this many milliseconds. */
  maxAgeMs?: number
}

/** One occurrence, as a `check` function returns it. */
export interface McpEventOccurrence<Data = unknown> {
  /** Stable identifier of the upstream event, used by clients to drop duplicates. */
  eventId: string
  /** When it happened, as an ISO 8601 string. Defaults to the time of the poll. */
  timestamp?: string
  /**
   * The `check` position after this occurrence, for an emitted occurrence of
   * an event type with `check`. Webhook subscribers persist it to resume from.
   */
  cursor?: string
  data: Data
  _meta?: Record<string, unknown>
}

/** What a `check` function returns. */
export interface McpEventCheckResult<Data = unknown> {
  events: McpEventOccurrence<Data>[]
  /** Where the next poll resumes, or `null` for an event type that cannot replay. */
  cursor: string | null
  /** More events are waiting past `maxEvents`. */
  hasMore?: boolean
  /** The supplied cursor was older than the upstream retains, so events were skipped. */
  truncated?: boolean
  /** Override `nextPollMs` for this poll response (for example, dynamic backoff or per-plan cadence). */
  nextPollMs?: number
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
  events: McpCatalogEvent[]
}

/**
 * Key of the function that adds a definition to what an endpoint serves. Not
 * exported from the package, so a definition is data to everyone but
 * `createMcpHandler`; spreading a definition keeps it.
 *
 * @internal
 */
export const buildDefinition: unique symbol = Symbol.for('nitro-mcp-toolkit.build')

/**
 * Key of the schemas a definition was given, so `createMcpHandler` can refuse
 * one that is not a Standard Schema before anything reads it.
 *
 * @internal
 */
export const definitionSchemas: unique symbol = Symbol.for('nitro-mcp-toolkit.schemas')

type McpDefinitionBuild = (identity: McpIdentity, into: McpCatalog, notify: McpNotifier) => void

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
  readonly kind: 'tool' | 'resource' | 'prompt' | 'event'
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
  /** Callable without a token on an endpoint with `anonymous`. */
  readonly public?: boolean
  readonly _meta?: Record<string, unknown>
  /** Set for discovered definitions; absent for hand-written ones. */
  readonly source?: McpDefinitionSource
  /** @internal */
  readonly [buildDefinition]: McpDefinitionBuild
  /** @internal */
  readonly [definitionSchemas]?: Readonly<Record<string, unknown>>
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
  /** Callable without a token on an endpoint with `anonymous`. */
  public?: true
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

/** @experimental MCP Events (SEP-3415) is a Beta extension. */
export interface McpEventType<Data = unknown, Args = unknown> extends McpDefinition {
  readonly kind: 'event'
  readonly name: string
  /**
   * Deliver occurrences to every webhook subscription whose arguments `match`,
   * on every endpoint serving this event type. Resolves once each delivery has
   * succeeded or exhausted its retries; keep the request alive until then, for
   * example with `event.waitUntil()` on serverless platforms.
   */
  emit(occurrences: McpEventOccurrence<Data> | McpEventOccurrence<Data>[]): Promise<void>
  /**
   * End a principal's webhook subscriptions, for example when their access is
   * revoked: each is deleted and its callback receives a signed `terminated`
   * envelope with `Forbidden`.
   */
  terminate(revoked: McpEventRevocation<Args>): Promise<void>
}
