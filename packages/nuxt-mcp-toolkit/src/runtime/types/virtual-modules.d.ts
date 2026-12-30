declare module '#nuxt-mcp-toolkit/config.mjs' {
  import type { McpServerInfo } from 'nitro-mcp-toolkit'

  const servers: { key: string, route: string, llms: boolean, load: () => Promise<McpServerInfo> }[]
  export default servers
}
