import { defineEventHandler, getQuery, getRequestURL, useRuntimeConfig } from 'nuxt/server'
import { mcpInstallLink } from 'nitro-mcp-toolkit/install'
import servers from '#nuxt-mcp-toolkit/config.mjs'

const CLIENT_NAMES = { cursor: 'Cursor', vscode: 'VS Code' } as const

function normalizeBaseURL(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed || trimmed === '.') return ''
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

function escapeHtmlAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeJs(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/'/g, '\\\'').replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
}

export default defineEventHandler(async (event) => {
  const base = normalizeBaseURL(useRuntimeConfig().app?.baseURL)
  const query = getQuery(event)
  const client = query.ide ?? 'cursor'
  if (client !== 'cursor' && client !== 'vscode') {
    return new Response(null, { status: 302, headers: { location: `${base}/` } })
  }

  // Mounted once per server, at `<route>/deeplink`. Nitro 3 keeps `app.baseURL`
  // on the request pathname while Nitro 2 strips it, so match both and always
  // include the base path in the client install URL. Honor `x-forwarded-proto`
  // so deployments behind a TLS-terminating proxy emit `https://` links.
  const requestURL = getRequestURL(event, { xForwardedProto: true })
  const pathname = requestURL.pathname.replace(/\/deeplink$/, '')
  const stripped = base && (pathname === base || pathname.startsWith(`${base}/`))
    ? (pathname.slice(base.length) || '/')
    : undefined
  const mounted = (stripped ? servers.find(server => server.route === stripped) : undefined)
    ?? servers.find(server => server.route === pathname)
  const route = mounted?.route ?? stripped ?? pathname
  const name = (typeof query.name === 'string' && query.name) || (await mounted?.load())?.name || 'mcp-server'
  const link = mcpInstallLink({ client, name, url: `${requestURL.origin}${base}${route}` })
  const clientName = CLIENT_NAMES[client]

  event.res.headers.set('Content-Type', 'text/html; charset=utf-8')
  // A custom protocol cannot be the target of an HTTP redirect, so the page navigates itself.
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Opening ${clientName}...</title>
  <style>
    body { font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0a0a0a; color: #fff; }
    .container { text-align: center; padding: 2rem; }
    a { color: #3b82f6; }
  </style>
</head>
<body>
  <div class="container">
    <p>Opening ${clientName}...</p>
    <p>If nothing happens, <a href="${escapeHtmlAttr(link)}">click here to install</a>.</p>
  </div>
  <script>window.location.href = "${escapeJs(link)}";</script>
</body>
</html>`
})
