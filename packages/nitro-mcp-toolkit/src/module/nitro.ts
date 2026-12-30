/**
 * A Nitro module serving one MCP endpoint. `handlerId` is the generated module
 * a route or a plugin imports to reach that endpoint's handler.
 */
export interface McpEndpoint {
  handlerId: string
  /** The name this endpoint's handler has on `nitro-mcp-toolkit/servers`. */
  exportName: string
}

export interface McpNitro {
  options: {
    rootDir: string
    buildDir: string
    scanDirs: string[]
    routesDir: string
    dev: boolean
    preset: string
    plugins: string[]
    virtual: Record<string, string | (() => string | Promise<string>)>
    handlers: {
      route?: string
      handler: string
      lazy?: boolean
      middleware?: boolean
    }[]
    typescript: object
    static: boolean
    runtimeConfig: Record<string, unknown>
    experimental: { tasks?: boolean }
    tasks: Record<string, { handler?: string; description?: string }>
    scheduledTasks: Record<string, string | string[]>
  }
  logger: {
    info: (...args: unknown[]) => void
    warn: (...args: unknown[]) => void
  }
  hooks: {
    hook: (name: 'close' | 'compiled', callback: () => void | Promise<void>) => void
  }
}

/**
 * What differs between the Nitro releases a module runs on. Hook names are
 * checked against each host's own list, so `McpNitro` names only hooks every
 * release has, and each entry point supplies the rest.
 */
export interface McpNitroHost {
  /** Generate the registry again after a definition file appears or goes. */
  reload: () => unknown
  /** Run `write` when Nitro writes its generated types, on releases that still do. */
  onTypes?: (write: () => Promise<void>) => void
}
