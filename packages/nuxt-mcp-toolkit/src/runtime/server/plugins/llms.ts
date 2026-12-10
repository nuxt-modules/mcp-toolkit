import type { ModuleOptions as LlmsOptions, LLMsSection } from 'nuxt-llms'
import type { McpServerInfo } from 'nitro-mcp-toolkit'
import { useServerHooks } from 'nuxt/server'
import servers from '#nuxt-mcp-toolkit/config.mjs'

const SECTION_TITLE = 'MCP Server'

function joinUrl(domain: string, path: string): string {
  if (URL.canParse(path)) return path
  return `${domain.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

function buildMcpLlmsSection(options: LlmsOptions, mounted: { route: string, server: McpServerInfo }[]): LLMsSection {
  const links: NonNullable<LLMsSection['links']> = mounted.flatMap(({ route, server }) => [
    {
      title: server.name,
      description: server.description
        ?? 'Streamable HTTP endpoint — connect an MCP client to this URL to call the tools, resources and prompts exposed by this site.',
      href: joinUrl(options.domain, route),
    },
    ...(server.websiteUrl ? [{ title: `${server.name} documentation`, href: server.websiteUrl }] : []),
  ])
  const [first] = mounted
  const endpoint = first ? joinUrl(options.domain, first.route) : options.domain

  return {
    title: SECTION_TITLE,
    description: mounted.length === 1 && first?.server.description
      ? first.server.description
      : `This site exposes Model Context Protocol (MCP) servers over streamable HTTP, starting at ${endpoint}.`,
    links,
  }
}

// `nuxt/server` hooks run on any server builder, where nuxt-llms calls `llms:generate`.
export default () => {
  useServerHooks().hook('llms:generate', async (_event, options) => {
    if (options.sections.some(section => section.title === SECTION_TITLE)) return

    const mounted = await Promise.all(servers.filter(server => server.llms).map(async ({ route, load }) => ({ route, server: await load() })))
    options.sections.push(buildMcpLlmsSection(options, mounted))
  })
}
