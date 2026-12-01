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
