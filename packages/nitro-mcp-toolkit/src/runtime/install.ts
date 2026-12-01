import { isNodeEvent, urlOf } from './node-event.ts'
import { slugify } from './route.ts'
import type { H3Event as McpRequestEvent } from 'h3/generic'
import type { McpHandler } from './handler.ts'
import type { McpNodeEvent } from './node-event.ts'

/** A client that can add an MCP server from a link. */
export type McpInstallClient = 'cursor' | 'vscode'

export interface McpInstallLinkOptions {
  client: McpInstallClient
  /** The name the client lists the server under. */
  name: string
  /** Absolute URL of the MCP endpoint. */
  url: string
}

/**
 * The link that opens a client and offers to add this server.
 *
 * @example
 * ```ts
 * mcpInstallLink({ client: 'vscode', name: mcp.server.name, url: 'https://example.com/mcp' })
 * ```
 */
export function mcpInstallLink({ client, name, url }: McpInstallLinkOptions): string {
  if (client === 'vscode') {
    return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name, type: 'http', url }))}`
  }
  const config = new TextEncoder().encode(JSON.stringify({ type: 'http', url }))
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${encodeURIComponent(name)}&config=${encodeURIComponent(btoa(String.fromCharCode(...config)))}`
}

export interface McpInstallBadgeOptions {
  /** @default 'cursor' */
  client?: McpInstallClient
  /** @default 'Install MCP in Cursor' or 'Install MCP in VS Code' */
  label?: string
  /** Hex colors without `#`: 3, 4, 6 or 8 digits. Anything else uses the default. */
  color?: string
  textColor?: string
  borderColor?: string
  /** @default true */
  icon?: boolean
}

const LABELS: Record<McpInstallClient, string> = {
  cursor: 'Install MCP in Cursor',
  vscode: 'Install MCP in VS Code',
}

const ICONS: Record<McpInstallClient, string> = {
  cursor: `<g transform="translate(8,7) scale(0.75)">
    <path fill="#999" d="M11.925 24l10.425-6-10.425-6L1.5 18l10.425 6z"/>
    <path fill="#bbb" d="M22.35 18V6L11.925 0v12l10.425 6z"/>
    <path fill="#aaa" d="M11.925 0L1.5 6v12l10.425-6V0z"/>
    <path fill="#888" d="M22.35 6L11.925 24V12L22.35 6z"/>
    <path fill="#fff" d="M22.35 6l-10.425 6L1.5 6h20.85z"/>
  </g>`,
  vscode: `<g transform="translate(8,7) scale(0.75)">
    <path fill="#007ACC" d="M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63l-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12L.326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128l9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"/>
  </g>`,
}

// Colors land inside SVG attributes, so only bare hex digits get through.
function hex(value: string | undefined, fallback: string): string {
  return value !== undefined && /^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)
    ? value
    : fallback
}

function textWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    if (ch === ' ') width += 3.6
    else if ('iIl|1!:;.,'.includes(ch)) width += 4.2
    else if ('fjrt()[]{}\'"/'.includes(ch)) width += 5.2
    else if ('mwMW'.includes(ch)) width += 10
    else if (ch >= 'A' && ch <= 'Z') width += 8.5
    else width += 7
  }
  return width
}

/**
 * An SVG badge for a README or a page, to pair with `mcpInstallLink`.
 *
 * @example
 * ```ts
 * new Response(mcpInstallBadge({ client: 'vscode' }), { headers: { 'content-type': 'image/svg+xml' } })
 * ```
 */
export function mcpInstallBadge(options: McpInstallBadgeOptions = {}): string {
  const { client = 'cursor', icon = true } = options
  const label = options.label || LABELS[client]
  const color = hex(options.color, '171717')
  const textColor = hex(options.textColor, 'ffffff')
  const borderColor = hex(options.borderColor, '404040')

  const width = Math.ceil((icon ? 26 : 0) + textWidth(label) + (icon ? 24 : 22))
  const escaped = label
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="32">
  <rect x="0.5" y="0.5" width="${width - 1}" height="31" rx="4" fill="#${color}" stroke="#${borderColor}"/>
  ${icon ? ICONS[client] : ''}
  <text x="${icon ? 34 : width / 2}" y="21" fill="#${textColor}" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="500" text-anchor="${icon ? 'start' : 'middle'}">${escaped}</text>
</svg>`
}

const CARD_TYPE = 'application/mcp-server-card+json'
const CARD_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json'
// The card schema caps `title` and `description` at 100 characters.
const MAX_TEXT = 100
const DISCOVERY_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET',
  'access-control-allow-headers': 'Content-Type, If-None-Match',
  'access-control-expose-headers': 'ETag',
} as const

/** An H3 v2 event, or the H3 v1 event a Nitro 2 route receives. */
export type McpDiscoveryEvent = McpRequestEvent | McpNodeEvent

function requestOf(event: McpDiscoveryEvent): { url: URL; method: string; headers: Headers } {
  return isNodeEvent(event)
    ? { url: urlOf(event), method: event.method, headers: event.headers }
    : { url: event.url, method: event.req.method, headers: event.req.headers }
}

function clip(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text
}

// Reverse-DNS from the host that served the request: `mcp.example.com` gives `com.example.mcp`.
function reverseHost(url: URL): string {
  return url.hostname
    .replace(/[^a-z0-9.-]/gi, '-')
    .split('.')
    .reverse()
    .join('.')
}

async function discoveryResponse(
  event: McpDiscoveryEvent,
  type: string,
  build: (url: URL) => object,
): Promise<Response> {
  const { url, method, headers } = requestOf(event)
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: DISCOVERY_CORS })

  const body = JSON.stringify(build(url))
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(body))
  const etag = `"${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}"`
  const responseHeaders = new Headers({
    ...DISCOVERY_CORS,
    'cache-control': 'public, max-age=3600',
    etag,
  })

  if (
    headers
      .get('if-none-match')
      ?.split(',')
      .some((tag) => tag.trim() === etag)
  ) {
    return new Response(null, { status: 304, headers: responseHeaders })
  }

  responseHeaders.set('content-type', type)
  return new Response(body, { headers: responseHeaders })
}

/**
 * Serves the MCP Server Card (SEP-2127) of the endpoint mounted on `route`,
 * built from its advertised identity and the request's origin. The card never
 * lists tools, resources or prompts.
 *
 * @experimental Follows the Server Card extension, which is still in Beta.
 *
 * @example
 * ```ts
 * // server/routes/mcp/server-card.ts
 * import { mcpServerCardHandler } from 'nitro-mcp-toolkit/install'
 * import { mcp } from 'nitro-mcp-toolkit/servers'
 *
 * export default mcpServerCardHandler(mcp, '/mcp')
 * ```
 */
export function mcpServerCardHandler(
  handler: Pick<McpHandler, 'server'>,
  route: string,
): (event: McpDiscoveryEvent) => Promise<Response> {
  const { name, version, title, description, icons, websiteUrl } = handler.server

  return (event) =>
    discoveryResponse(event, CARD_TYPE, (url) => ({
      $schema: CARD_SCHEMA,
      name: `${reverseHost(url)}/${slugify(route)}`,
      version,
      description: clip(description ?? `${title ?? name} MCP server`),
      ...(title !== undefined ? { title: clip(title) } : {}),
      ...(websiteUrl !== undefined ? { websiteUrl } : {}),
      ...(icons !== undefined ? { icons } : {}),
      remotes: [{ type: 'streamable-http', url: `${url.origin}${route}` }],
    }))
}

/**
 * Serves an AI Catalog listing the Server Card of each endpoint route given,
 * so clients can discover them from the domain. Mount it on
 * `/.well-known/ai-catalog.json`.
 *
 * @experimental Follows the Server Card extension, which is still in Beta.
 *
 * @example
 * ```ts
 * // server/routes/.well-known/ai-catalog.json.ts
 * import { mcpAiCatalogHandler } from 'nitro-mcp-toolkit/install'
 *
 * export default mcpAiCatalogHandler(['/mcp'])
 * ```
 */
export function mcpAiCatalogHandler(
  routes: readonly string[],
): (event: McpDiscoveryEvent) => Promise<Response> {
  return (event) =>
    discoveryResponse(event, 'application/ai-catalog+json', (url) => ({
      specVersion: '1.0',
      entries: routes.map((route) => ({
        identifier: `urn:air:${url.hostname}:mcp:${slugify(route)}`,
        type: CARD_TYPE,
        url: `${url.origin}${route}/server-card`,
      })),
    }))
}
