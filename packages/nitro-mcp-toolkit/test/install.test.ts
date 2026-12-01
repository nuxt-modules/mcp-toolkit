import { describe, expect, it } from 'vitest'
import { mcpInstallBadge, mcpInstallLink } from '../src/runtime/install.ts'

const url = 'https://example.com/admin/mcp'

describe('mcpInstallLink', () => {
  it('hands Cursor the name and a base64 config pointing at the endpoint', () => {
    const link = new URL(mcpInstallLink({ client: 'cursor', name: 'Démo ✓', url }))
    expect(`${link.protocol}//${link.host}${link.pathname}`).toBe(
      'cursor://anysphere.cursor-deeplink/mcp/install',
    )
    expect(link.searchParams.get('name')).toBe('Démo ✓')
    const config = Uint8Array.from(atob(link.searchParams.get('config')!), (c) => c.charCodeAt(0))
    expect(JSON.parse(new TextDecoder().decode(config))).toEqual({ type: 'http', url })
  })

  it('hands VS Code the name and endpoint as one JSON payload', () => {
    const link = mcpInstallLink({ client: 'vscode', name: 'Démo ✓', url })
    expect(link.startsWith('vscode:mcp/install?')).toBe(true)
    expect(JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)))).toEqual({
      name: 'Démo ✓',
      type: 'http',
      url,
    })
  })
})

describe('mcpInstallBadge', () => {
  it('labels the badge for its client unless told otherwise', () => {
    expect(mcpInstallBadge()).toContain('>Install MCP in Cursor</text>')
    expect(mcpInstallBadge({ client: 'vscode' })).toContain('>Install MCP in VS Code</text>')
    expect(mcpInstallBadge({ label: 'Add it' })).toContain('>Add it</text>')
  })

  it('keeps hex colors and drops anything that could leave the attribute', () => {
    expect(mcpInstallBadge({ color: '17171780' })).toContain('fill="#17171780"')
    const svg = mcpInstallBadge({ color: 'fff"/><script>', textColor: '#fff', borderColor: 'red' })
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('fill="#171717"')
    expect(svg).toContain('fill="#ffffff"')
    expect(svg).toContain('stroke="#404040"')
  })

  it('escapes the label', () => {
    expect(mcpInstallBadge({ label: '<b>"x"</b>' })).toContain(
      '>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</text>',
    )
  })

  it('leaves the icon out when asked', () => {
    expect(mcpInstallBadge({ icon: false })).not.toContain('<path')
    expect(mcpInstallBadge()).toContain('<path')
  })
})
