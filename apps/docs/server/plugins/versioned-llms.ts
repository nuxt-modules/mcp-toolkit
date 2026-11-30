import type { H3Event } from 'h3'

type LlmsOptions = { domain: string, sections: { title: string, contentCollection?: string, links?: { title: string, description?: string, href: string }[] }[] }

// hookable passes `[name, event, options, contents]` before the callbacks and, once its caller has shifted
// the name off the same array, `[event, options, contents]` after them.
function fullArgs(args: unknown[]) {
  return (typeof args[0] === 'string' ? args.slice(1) : args) as [H3Event, LlmsOptions, string[]]
}

// `/llms-full.txt` holds the default version and `/<version>/llms-full.txt` each version, so an agent
// never reads two APIs in one document. Narrowing before every callback keeps it independent of plugin order.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.beforeEach(({ name, args }) => {
    if (name !== 'llms:generate:full') return
    const [event, options] = fullArgs(args)
    const version = getDocsVersion(getRequestURL(event).pathname) ?? DEFAULT_DOCS_VERSION
    options.sections = options.sections.filter(section => !section.contentCollection || section.contentCollection === version.collection)
  })

  // nuxt-agent-discovery opens every full document with the homepage, which links to the default version.
  nitroApp.hooks.afterEach(({ name, args }) => {
    if (name !== 'llms:generate:full') return
    const [event, , contents] = fullArgs(args)
    const version = getDocsVersion(getRequestURL(event).pathname)
    if (!version || version.slug === DEFAULT_DOCS_VERSION.slug) return
    const home = contents.findIndex(markdown => markdown.startsWith('<landing-'))
    if (home !== -1) contents.splice(home, 1)
  })

  nitroApp.hooks.hook('llms:generate', (_event: H3Event, options: LlmsOptions) => {
    const sets = options.sections.find(section => section.title === 'Documentation Sets')
    if (!sets) return
    sets.links = DOCS_VERSIONS.toSorted((a, b) => Number(a.prerelease) - Number(b.prerelease)).map(version => ({
      title: `Nuxt MCP Toolkit ${version.label}${version.prerelease ? ' (beta)' : ''}`,
      description: `Every page of the ${version.label} documentation (\`@nuxtjs/mcp-toolkit@${version.distTag}\`) in one file.${version.slug === DEFAULT_DOCS_VERSION.slug ? ' Also served at /llms-full.txt.' : ''}`,
      href: `${options.domain}/${version.slug}/llms-full.txt`,
    }))
  })
})
