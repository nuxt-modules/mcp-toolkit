import { streamText, convertToModelMessages, safeValidateUIMessages } from 'ai'

// Docus' assistant endpoint, which it drops when the app defines this route, told which version the reader is on.
// The chat sends no page context, so the version comes from the page that posted it.
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const validated = await safeValidateUIMessages({ messages: body?.messages })
  // The chat only sends text. The AI SDK would download a file part's URL from this server, private hosts included.
  if (!validated.success || validated.data.some(message => message.parts.some(part => part.type === 'file'))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid messages' })
  }
  const config = useRuntimeConfig()
  const referer = getRequestHeader(event, 'referer')
  const version = (referer && URL.canParse(referer) && getDocsVersion(new URL(referer).pathname)) || DEFAULT_DOCS_VERSION
  const options = await getAssistantDefaultOptions(event)

  return createAssistantResponse(streamText({
    ...options,
    instructions: `${options.instructions}

**Documentation version (CRITICAL):**
- The user is reading the ${version.label}${version.prerelease ? ' beta' : ''} documentation, for \`@nuxtjs/mcp-toolkit@${version.distTag}\`. Other versions: ${DOCS_VERSIONS.filter(v => v.slug !== version.slug).map(v => `${v.label} (\`@${v.distTag}\`)`).join(', ')}.
- Always call list-pages with \`version: "${version.slug}"\`, and only read pages whose path starts with \`/${version.slug}/\`.
- Answer for ${version.label} only. The APIs differ between versions, so only bring in another version when the user asks about it or about upgrading, and then name the version.`,
    model: config.assistant.model,
    providerOptions: { gateway: { caching: 'auto' } },
    messages: await convertToModelMessages(validated.data),
  }))
})
