import { streamText, convertToModelMessages, safeValidateUIMessages } from 'ai'

// Docus' assistant endpoint, which it drops when the app defines this route, with its messages validated first.
export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const validated = await safeValidateUIMessages({ messages: body?.messages })
  // The chat only sends text. The AI SDK would download a file part's URL from this server, private hosts included.
  if (!validated.success || validated.data.some(message => message.parts.some(part => part.type === 'file'))) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid messages' })
  }
  const config = useRuntimeConfig()

  return createAssistantResponse(streamText({
    ...await getAssistantDefaultOptions(event),
    model: config.assistant.model,
    providerOptions: { gateway: { caching: 'auto' } },
    messages: await convertToModelMessages(validated.data),
  }))
})
