declare module '#nuxt-mcp-toolkit/config.mjs' {
  import type { McpServerInfo } from 'nitro-mcp-toolkit'

  export const baseRoute: string
  const servers: { key: string, route: string, load: () => Promise<McpServerInfo> }[]
  export default servers
}
