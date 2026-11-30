// `/<version>/llms-full.txt`: what nuxt-llms' `/llms-full.txt` does, with that version's pages only.
export default defineEventHandler(async (event) => {
  const version = getDocsVersion(getRequestURL(event).pathname)!
  const contents: string[] = []
  if (version.prerelease) {
    contents.push(`> This is the ${version.label} beta documentation (\`@nuxtjs/mcp-toolkit@${version.distTag}\`). Its APIs may still change during the beta. The stable release is documented at ${useRuntimeConfig(event).llms.domain}/${DEFAULT_DOCS_VERSION.slug}/llms-full.txt.`)
  }
  await useNitroApp().hooks.callHook('llms:generate:full', event, {
    domain: useRuntimeConfig(event).llms.domain,
    sections: [{ title: version.label, contentCollection: version.collection }],
  }, contents)
  setHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  return contents.join('\n\n')
})
