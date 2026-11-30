// `/<version>/llms-full.txt`: what nuxt-llms' `/llms-full.txt` does, with that version's pages only.
export default defineEventHandler(async (event) => {
  const version = getDocsVersion(getRequestURL(event).pathname)!
  const contents: string[] = []
  await useNitroApp().hooks.callHook('llms:generate:full', event, {
    domain: useRuntimeConfig(event).llms.domain,
    sections: [{ title: version.label, contentCollection: version.collection }],
  }, contents)
  setHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
  return contents.join('\n\n')
})
