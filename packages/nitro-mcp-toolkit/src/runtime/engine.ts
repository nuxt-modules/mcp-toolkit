import { configError } from './errors.ts'
import type { H3Event } from 'h3'
import type { McpEngineAuthOptions } from './auth.ts'
import type { McpNotifier } from './context.ts'
import type { McpCatalog, McpCatalogTool } from './definition.ts'
import type { McpExtension } from './extension.ts'
import type { McpEra, McpLimitsOptions, McpSessionOptions } from './handler.ts'
import type { Icon } from './spec.ts'

/**
 * What `createMcpHandler` hands an engine once it has resolved the options:
 * authentication already wraps `authorize`, the origin check already carries
 * the loopback default, and the catalog is built.
 *
 * @experimental The engine contract may change in any release.
 */
export interface McpEngineSpec {
  server: {
    name: string
    version: string
    title?: string
    description?: string
    icons?: Icon[]
    websiteUrl?: string
    instructions?: string
    logging?: boolean
  }
  era?: McpEra
  session?: boolean | McpSessionOptions
  limits?: false | McpLimitsOptions
  origin:
    | false
    | {
        allow?: string[]
        allowMissing?: boolean
        validate: (origin: string, event: H3Event) => boolean | Promise<boolean>
      }
  auth?: false | McpEngineAuthOptions
  /**
   * Whether `auth` admits this request without a credential. Reads headers
   * only: an admitted request reaches definitions unauthenticated, and they
   * refuse it themselves when they are not public.
   */
  anonymous?: (event: H3Event) => boolean
  catalog: McpCatalog
  /** Protocol extensions to advertise and serve, already set up. */
  extensions?: readonly McpExtension[]
  /**
   * The tools this request may see, after `enabled`, `toolEnabled` and
   * `X-MCP-Tools`. With `prepare`, it reads what `prepare` stored for the request.
   */
  selectTools: (event: H3Event) => readonly McpCatalogTool[]
  /**
   * Set when the tool catalog depends on the caller. The engine calls it once
   * origin and authentication pass and before serving the request; a response
   * it returns, such as `400` for an unknown `X-MCP-Tools` name, is the answer.
   */
  prepare?: (event: H3Event) => Promise<Response | undefined>
}

/** @experimental The engine contract may change in any release. */
export interface McpEngineHandler {
  /** Serve one MCP request. */
  handle: (event: H3Event) => Promise<Response>
  /**
   * Run origin and authentication alone. A request that passes them is
   * answered without reaching any definition.
   */
  gate: (event: H3Event) => Promise<Response>
  /** Push list-changed and resource-updated events to listening clients. */
  notify: McpNotifier
}

/**
 * Endpoint options an engine may not serve. `createMcpHandler` refuses an
 * option the chosen engine sets to `false`, before the engine is created.
 *
 * @experimental The engine contract may change in any release.
 */
export interface McpEngineSupport {
  /** Extension plugins, the engine's own `Plugins` argument. */
  plugins?: boolean
  /** Legacy protocol sessions (`session`). */
  sessions?: boolean
  /** Serving only 2025-era clients (`era: 'legacy'`). */
  legacyOnly?: boolean
}

const FEATURES = {
  plugins: 'extension plugins',
  sessions: 'legacy sessions',
  legacyOnly: "`era: 'legacy'` alone",
} satisfies Record<keyof McpEngineSupport, string>

/**
 * Refuse every option in `used` that the engine does not support.
 *
 * @internal
 */
export function assertSupported(
  engine: Pick<McpEngine, 'name' | 'supports'>,
  used: Record<keyof McpEngineSupport, boolean>,
): void {
  const refused = (Object.keys(FEATURES) as (keyof McpEngineSupport)[]).filter(
    (feature) => used[feature] && engine.supports?.[feature] === false,
  )
  if (refused.length)
    throw configError(
      'mcp.UNSUPPORTED_BY_ENGINE',
      `The ${engine.name} engine does not support ${refused.map((feature) => FEATURES[feature]).join(', ')}.`,
    )
}

/**
 * A protocol engine: turns a toolkit catalog into an MCP endpoint.
 * `Plugins` is the engine's own extension contract; plugins written for one
 * engine do not carry over to another.
 *
 * @experimental The engine contract may change in any release.
 */
export interface McpEngine<Plugins = unknown> {
  readonly name: string
  /** Options the engine refuses, set to `false`. Leaving one out means the engine supports it. */
  readonly supports?: McpEngineSupport
  create: (spec: McpEngineSpec, plugins?: Plugins) => McpEngineHandler
}

/**
 * Type an engine. An identity function, like the `defineMcp*` helpers.
 *
 * @experimental The engine contract may change in any release.
 */
export function defineMcpEngine<Plugins>(engine: McpEngine<Plugins>): McpEngine<Plugins> {
  return engine
}
