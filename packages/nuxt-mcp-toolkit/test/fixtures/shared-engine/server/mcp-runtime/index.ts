import { createMcpOAuth, defineMcpServer } from '@nuxtjs/mcp-toolkit/server'
import { useRuntimeConfig } from 'nuxt/server'

export default defineMcpServer({
  browserRedirect: 'https://docs.example.com/runtime-mcp',
  oauth: createMcpOAuth({
    resource: 'https://nuxt.example.com/runtime/mcp',
    issuer: ['https://auth.example.com'],
    scopes: ['read'],
    verify(token, event) {
      const memberToken = useRuntimeConfig().mcpRuntimeToken
      if (token !== memberToken && token !== 'outsider-token') return false
      event.context.oauth = { sub: token === memberToken ? 'member' : 'outsider', scope: 'read' }
      return true
    },
  }),
  authorize: (claims, event) => claims.sub === 'member'
    && claims.scope === 'read'
    && event.context.user === 'demo-user',
})
