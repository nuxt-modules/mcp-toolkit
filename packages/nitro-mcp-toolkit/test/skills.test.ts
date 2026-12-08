import { SkillsClient } from '@modelcontextprotocol/client/ext/skills'
import { describe, expect, it } from 'vitest'
import { MODERN_PROTOCOL_VERSION, createMcpHandler } from '../src/runtime/index.ts'
import type { McpSkill, McpSkills } from '../src/runtime/index.ts'
import { createMcpTestClient } from '../src/testing/index.ts'

const skillMd = (name: string, description: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n`

const codeReview: McpSkill = {
  path: 'code-review',
  files: {
    'SKILL.md': skillMd(
      'code-review',
      "Review code using the team's checklist.",
      'created: 2026-01-01\nupdated: 2026-01-01T12:30:00Z\nmetadata:\n  published: 2026-01-01\n  author: acme\n',
    ),
    'references/checklist.md': '- Tests\n- Names\n',
  },
}

const refunds: McpSkill = {
  path: 'acme/billing/refunds',
  files: {
    'SKILL.md': skillMd('refunds', 'Process refunds per company policy'),
    'templates/email.md': 'Dear customer,\n',
    'templates/logo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]),
  },
}

async function connect(skills: McpSkills, options: Parameters<typeof createMcpTestClient>[1] = {}) {
  const client = await createMcpTestClient(createMcpHandler({ skills }), options)
  return Object.assign(client, { skills: new SkillsClient(client) })
}

describe('skills extension', () => {
  it('declares the extension with directory reads', async () => {
    await using client = await connect([codeReview])
    expect(client.skills.supported).toBe(true)
    expect(client.skills.directoryRead).toBe(true)
    expect(client.getServerCapabilities()?.resources).toBeDefined()
  })

  it('lists entries whose manifests the official client verifies, nested skills included', async () => {
    await using client = await connect([codeReview, refunds])
    const listing = await client.skills.list()
    expect(listing).toMatchObject({ invalid: [], ttlMs: 0, cacheScope: 'private' })
    expect(listing.skills.map((skill) => skill.uri)).toEqual([
      'skill://code-review/SKILL.md',
      'skill://acme/billing/refunds/SKILL.md',
    ])
    // YAML dates and timestamps stay the strings the file has, as the spec's verbatim frontmatter requires.
    expect(listing.skills[0]!.frontmatter).toEqual({
      name: 'code-review',
      description: "Review code using the team's checklist.",
      created: '2026-01-01',
      updated: '2026-01-01T12:30:00Z',
      metadata: { published: '2026-01-01', author: 'acme' },
    })

    const [review, refund] = listing.skills
    const instructions = await client.skills.read(review!)
    expect(instructions).toMatchObject({ verified: true, mimeType: 'text/markdown' })
    expect(await client.skills.read(review!, 'references/checklist.md')).toMatchObject({
      verified: true,
      text: '- Tests\n- Names\n',
    })
    const logo = await client.skills.read(refund!, 'templates/logo.png')
    expect(logo).toMatchObject({ verified: true, mimeType: 'image/png' })
    expect([...logo.bytes]).toEqual([0x89, 0x50, 0x4e, 0x47, 0, 255])
  })

  it('answers skills/get by URI and refuses a URI it does not serve', async () => {
    await using client = await connect([refunds])
    const { skill } = await client.skills.get('skill://acme/billing/refunds/SKILL.md')
    expect(skill.frontmatter.name).toBe('refunds')
    await expect(client.skills.get('skill://acme/billing/SKILL.md')).rejects.toThrow(
      'No skill is served at skill://acme/billing/SKILL.md',
    )
  })

  it('reads directories one level at a time', async () => {
    await using client = await connect([refunds])
    const root = await client.skills.readDirectory('skill://acme/billing/refunds')
    expect(root.resources).toEqual([
      expect.objectContaining({ uri: 'skill://acme/billing/refunds/SKILL.md', name: 'SKILL.md' }),
      {
        uri: 'skill://acme/billing/refunds/templates',
        name: 'templates',
        mimeType: 'inode/directory',
      },
    ])
    const templates = await client.skills.readDirectory('skill://acme/billing/refunds/templates')
    expect(templates.resources.map((resource) => resource.name)).toEqual(['email.md', 'logo.png'])
    await expect(
      client.skills.readDirectory('skill://acme/billing/refunds/SKILL.md'),
    ).rejects.toThrow('is not a directory resource')
  })

  it('pages skills/list without splitting a manifest', async () => {
    const many = Array.from({ length: 150 }, (_, index): McpSkill => {
      const name = `skill-${index}`
      return { path: name, files: { 'SKILL.md': skillMd(name, `Skill ${index}`) } }
    })
    const handler = createMcpHandler({ skills: many })
    const page = async (cursor?: string) => {
      const response = await handler.fetch(
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
            'mcp-method': 'skills/list',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'skills/list',
            params: {
              ...(cursor === undefined ? {} : { cursor }),
              _meta: {
                'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          }),
        }),
      )
      return ((await response.json()) as { result: { skills: any[]; nextCursor?: string } }).result
    }
    const first = await page()
    expect(first.skills).toHaveLength(100)
    const second = await page(first.nextCursor)
    expect(second.skills.map((skill) => skill.frontmatter.name)).toEqual(
      many.slice(100).map((skill) => skill.path),
    )
    expect(second.nextCursor).toBeUndefined()
    await using client = await connect(many)
    expect((await client.skills.list()).skills).toHaveLength(150)
  })

  it('serves each caller only the skills the function returns for it', async () => {
    const skills: McpSkills = (event) => {
      const org = event.req.headers.get('x-org')!
      return [{ path: `${org}/policy`, files: { 'SKILL.md': skillMd('policy', `${org} policy`) } }]
    }
    await using acme = await connect(skills, { headers: { 'x-org': 'acme' } })
    await using globex = await connect(skills, { headers: { 'x-org': 'globex' } })
    expect((await acme.skills.list()).skills.map((skill) => skill.uri)).toEqual([
      'skill://acme/policy/SKILL.md',
    ])
    await expect(globex.readResource({ uri: 'skill://acme/policy/SKILL.md' })).rejects.toThrow()
    await expect(globex.skills.get('skill://acme/policy/SKILL.md')).rejects.toThrow()
  })

  it('fails a request when a skill breaks the Agent Skills rules', async () => {
    await using client = await connect([
      { path: 'tools/review', files: { 'SKILL.md': skillMd('code-review', 'Mismatched') } },
    ])
    await expect(client.skills.list()).rejects.toThrow(
      /Skill \\"tools\/review\\" is invalid: `name` is \\"code-review\\", but must match the skill's directory/,
    )
  })

  it('lets a 2025-era client read skill files as ordinary resources', async () => {
    await using client = await createMcpTestClient(createMcpHandler({ skills: [refunds] }), {
      era: 'legacy',
    })
    expect(client.getServerCapabilities()).not.toHaveProperty('extensions')
    const { resources } = await client.listResources()
    expect(resources).toEqual([
      expect.objectContaining({
        uri: 'skill://acme/billing/refunds/SKILL.md',
        name: 'refunds',
        description: 'Process refunds per company policy',
      }),
    ])
    const { contents } = await client.readResource({
      uri: 'skill://acme/billing/refunds/templates/email.md',
    })
    expect(contents).toEqual([
      {
        uri: 'skill://acme/billing/refunds/templates/email.md',
        mimeType: 'text/markdown',
        text: 'Dear customer,\n',
      },
    ])
  })
})
