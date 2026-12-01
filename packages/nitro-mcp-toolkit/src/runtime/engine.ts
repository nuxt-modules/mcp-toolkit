import type { H3Event } from 'h3'
import type { McpAuthOptions } from './auth.ts'
import type { McpNotifier } from './context.ts'
import type { McpCatalog, McpCatalogTool } from './definition.ts'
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
  auth?: false | McpAuthOptions
  catalog: McpCatalog
  /** The tools this request may see, after `X-MCP-Tools`. Cached by the toolkit. */
  selectTools: (event: H3Event) => readonly McpCatalogTool[]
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
 * A protocol engine: turns a toolkit catalog into an MCP endpoint.
 * `Plugins` is the engine's own extension contract; plugins written for one
 * engine do not carry over to another.
 *
 * @experimental The engine contract may change in any release.
 */
export interface McpEngine<Plugins = unknown> {
  readonly name: string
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
