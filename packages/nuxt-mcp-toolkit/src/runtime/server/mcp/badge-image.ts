import { defineEventHandler, getQuery } from 'nuxt/server'
import { mcpInstallBadge } from 'nitro-mcp-toolkit/install'

export default defineEventHandler((event) => {
  const query = getQuery(event)
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

  event.res.headers.set('Content-Type', 'image/svg+xml')
  event.res.headers.set('Content-Security-Policy', 'default-src \'none\'; style-src \'unsafe-inline\'; sandbox')
  event.res.headers.set('Cache-Control', 'public, max-age=86400')

  return mcpInstallBadge({
    client: query.ide === 'vscode' ? 'vscode' : 'cursor',
    label: text(query.label),
    color: text(query.color),
    textColor: text(query.textColor),
    borderColor: text(query.borderColor),
    icon: query.icon !== 'false',
  })
})
