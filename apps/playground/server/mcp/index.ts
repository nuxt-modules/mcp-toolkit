import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpServer({
  name: 'Playground MCP',
  description: 'A demo MCP server showcasing authentication, todos, and user management.',
  instructions: 'Every request needs a playground API key as a bearer token. Use list-todos before create-todo to avoid duplicates.',
  auth: {
    schemes: ['bearer'],
    validate: async ({ token }, event) => {
      const result = await getApiKeyUser(token)
      if (!result) return false
      event.context.user = result.user
      event.context.userId = result.user.id
      return true
    },
  },
})
