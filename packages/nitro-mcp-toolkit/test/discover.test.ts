import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, normalize } from 'pathe'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  DEFINITION_DIRS,
  discoverDefinitions,
  discoverExtensions,
  discoverSkills,
} from '../src/module/discover.ts'
import { loadMarkdownPrompts } from '../src/module/prompts.ts'
import { loadSkills } from '../src/module/skills.ts'
import { identityFromFilename, serverNameFromPackage } from '../src/module/naming.ts'

describe('identityFromFilename', () => {
  it.each([
    ['list-documentation.ts', 'list-documentation', 'List Documentation'],
    ['listDocumentation.ts', 'list-documentation', 'List Documentation'],
    ['list_documentation.js', 'list-documentation', 'List Documentation'],
    ['greet.mts', 'greet', 'Greet'],
    ['design_system.md', 'design-system', 'Design System'],
  ])('reads %s as %s', (filename, name, title) => {
    expect(identityFromFilename(filename)).toEqual({ name, title })
  })
})

describe('serverNameFromPackage', () => {
  it.each([
    ['shop', '/mcp', ['/mcp'], 'shop'],
    ['@acme/shop', '/api/mcp', ['/api/mcp'], 'shop'],
    ['@acme/shop', '/mcp', ['/mcp', '/mcp/admin'], 'shop'],
    ['@acme/shop', '/mcp/admin', ['/mcp', '/mcp/admin'], 'shop-admin'],
    ['shop', '/admin/mcp', ['/mcp', '/admin/mcp'], 'shop-admin'],
    ['shop', '/v2/Partners/mcp', ['/mcp', '/v2/Partners/mcp'], 'shop-v2-partners'],
    ['nuxt-app', '/mcp', ['/mcp'], undefined],
    ['nitro-app', '/mcp', ['/mcp'], undefined],
    [undefined, '/mcp', ['/mcp'], undefined],
  ] as const)('reads %s on %s as %s', (packageName, route, routes, expected) => {
    expect(serverNameFromPackage(packageName, route, routes)).toBe(expected)
  })
})

describe('directory overlays', () => {
  let root: string
  let app: string
  let base: string

  beforeAll(async () => {
    root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-overlays-'))))
    app = join(root, 'app')
    base = join(root, 'base')
    for (const layer of [app, base]) {
      for (const kind of DEFINITION_DIRS) {
        await mkdir(join(layer, kind, 'nested'), { recursive: true })
        await writeFile(join(layer, kind, 'nested/shared.ts'), 'export default {}')
      }
    }
    await writeFile(join(app, 'extensions.ts'), 'export default []')
    await writeFile(join(base, 'plugins.ts'), 'export default []')
    await writeFile(join(base, 'tools/inherited.ts'), 'export default {}')
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('uses the first matching relative file across all definition kinds', async () => {
    const definitions = await discoverDefinitions([app, base])
    expect(definitions.map((definition) => definition.file)).toEqual([
      'tools/inherited.ts',
      'tools/nested/shared.ts',
      'resources/nested/shared.ts',
      'prompts/nested/shared.ts',
      'events/nested/shared.ts',
    ])
    for (const definition of definitions.filter((definition) => definition.name === 'shared')) {
      expect(definition.path).toBe(join(app, definition.file))
      expect(definition.group).toBe('nested')
    }
    expect(definitions[0]?.path).toBe(join(base, 'tools/inherited.ts'))
  })

  it('keeps the chosen directory order and does not mutate it', async () => {
    const roots = [base, app] as const
    const definitions = await discoverDefinitions(roots)
    expect(
      definitions.find((definition) => definition.file === 'tools/nested/shared.ts')?.path,
    ).toBe(join(base, 'tools/nested/shared.ts'))
    expect(roots).toEqual([base, app])
  })

  it('includes generated specifiers without resolving them as filesystem paths', async () => {
    const definitions = await discoverDefinitions([], {
      tools: ['#generated/generatedTool.mjs'],
      resources: ['#generated/document.ts'],
      prompts: ['integration/generatedPrompt'],
    })
    expect(definitions).toEqual([
      {
        dir: 'tools',
        path: '#generated/generatedTool.mjs',
        file: 'tools/generatedTool.mjs',
        name: 'generated-tool',
        title: 'Generated Tool',
      },
      {
        dir: 'resources',
        path: '#generated/document.ts',
        file: 'resources/document.ts',
        name: 'document',
        title: 'Document',
      },
      {
        dir: 'prompts',
        path: 'integration/generatedPrompt',
        file: 'prompts/generatedPrompt',
        name: 'generated-prompt',
        title: 'Generated Prompt',
      },
    ])
  })

  it('uses the first directory containing extensions and inherits when it has none', async () => {
    await expect(discoverExtensions([app, base])).resolves.toEqual([join(app, 'extensions.ts')])
    await expect(discoverExtensions([join(root, 'missing'), base])).resolves.toEqual([
      join(base, 'plugins.ts'),
    ])
    await expect(discoverExtensions([])).resolves.toEqual([])
  })

  it('reports all extensions files in the selected layer so ambiguity is still rejected', async () => {
    await mkdir(join(root, 'ambiguous'))
    await writeFile(join(root, 'ambiguous/plugins.ts'), 'export default []')
    await writeFile(join(root, 'ambiguous/plugins.mjs'), 'export default []')
    await expect(discoverExtensions([join(root, 'ambiguous'), base])).resolves.toEqual([
      join(root, 'ambiguous/plugins.mjs'),
      join(root, 'ambiguous/plugins.ts'),
    ])
  })
})

describe('skills', () => {
  let root: string

  beforeAll(async () => {
    root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-skills-'))))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function write(base: string, files: Record<string, string>) {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(base, file, '..'), { recursive: true })
      await writeFile(join(base, file), content)
    }
  }

  const skillMd = (name: string) => `---\nname: ${name}\ndescription: ${name} skill\n---\n`

  it('gives each file to the deepest skill containing it, and the first folder a skill path', async () => {
    const app = join(root, 'owners/app')
    const base = join(root, 'owners/base')
    await write(join(app, 'skills'), {
      'outer/SKILL.md': skillMd('outer'),
      'outer/notes.md': 'outer notes',
      'outer/inner/SKILL.md': skillMd('inner'),
      'outer/inner/notes.md': 'inner notes',
      'loose.md': 'belongs to no skill',
    })
    await write(join(base, 'skills'), {
      'outer/SKILL.md': skillMd('outer'),
      'outer/base-only.md': 'shadowed',
      'shared/SKILL.md': skillMd('shared'),
    })

    const skills = await discoverSkills([join(app, 'skills'), join(base, 'skills')])
    expect(skills.map(({ path, files }) => ({ path, files }))).toEqual([
      { path: 'outer', files: ['notes.md', 'SKILL.md'] },
      { path: 'outer/inner', files: ['notes.md', 'SKILL.md'] },
      { path: 'shared', files: ['SKILL.md'] },
    ])
    expect(skills[0]!.dir).toBe(join(app, 'skills/outer'))
  })

  it('fails the build on a skill that breaks the Agent Skills rules', async () => {
    const dir = join(root, 'invalid')
    await write(join(dir, 'skills'), { 'review/SKILL.md': skillMd('code-review') })
    await expect(loadSkills([join(dir, 'skills')])).rejects.toThrow(
      'Skill "review" is invalid: `name` is "code-review", but must match the skill\'s directory',
    )
  })

  it('keeps text files as text and inlines other bytes as base64', async () => {
    const dir = join(root, 'binary')
    await write(join(dir, 'skills'), { 'pack/SKILL.md': skillMd('pack') })
    await writeFile(join(dir, 'skills/pack/blob.bin'), new Uint8Array([0, 255, 1]))
    const [skill] = await loadSkills([join(dir, 'skills')])
    expect(skill!.files).toEqual({
      'SKILL.md': { text: skillMd('pack') },
      'blob.bin': { base64: 'AP8B' },
    })
  })
})

describe('markdown prompts', () => {
  let root: string

  beforeAll(async () => {
    root = normalize(await realpath(await mkdtemp(join(tmpdir(), 'mcp-prompts-'))))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function load(files: Record<string, string>, modulePrompts: string[] = []) {
    const dir = await mkdtemp(join(root, 'app-'))
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(dir, 'prompts', file, '..'), { recursive: true })
      await writeFile(join(dir, 'prompts', file), content)
    }
    for (const file of modulePrompts)
      await writeFile(join(dir, 'prompts', file), 'export default {}')
    return loadMarkdownPrompts([dir], await discoverDefinitions(dir))
  }

  it('reads the frontmatter and keeps the body between its blank lines verbatim', async () => {
    await expect(
      load({
        'design-system.md':
          '---\nname: design_system\ndescription: Apply the tokens.\n---\n\n\n  Indented first line.\n\nSecond paragraph.\n\n',
        'ops/plain.md': 'No frontmatter.',
      }),
    ).resolves.toEqual([
      {
        name: 'design_system',
        title: 'Design System',
        description: 'Apply the tokens.',
        file: 'prompts/design-system.md',
        text: '  Indented first line.\n\nSecond paragraph.',
      },
      {
        name: 'plain',
        title: 'Plain',
        file: 'prompts/ops/plain.md',
        group: 'ops',
        text: 'No frontmatter.',
      },
    ])
  })

  it('normalizes CRLF line endings, strips a UTF-8 BOM, and handles empty frontmatter before a horizontal rule', async () => {
    await expect(
      load({
        'windows.md':
          '\uFEFF---\r\nname: windows_prompt\r\ndescription: Authored on Windows.\r\n---\r\n\r\nFirst line.\r\n\r\nSecond line.\r\n',
        'empty-frontmatter.md': '---\n---\n\nFirst section.\n\n---\n\nSecond section.\n',
      }),
    ).resolves.toEqual([
      {
        name: 'empty-frontmatter',
        title: 'Empty Frontmatter',
        file: 'prompts/empty-frontmatter.md',
        text: 'First section.\n\n---\n\nSecond section.',
      },
      {
        name: 'windows_prompt',
        title: 'Windows',
        description: 'Authored on Windows.',
        file: 'prompts/windows.md',
        text: 'First line.\n\nSecond line.',
      },
    ])
  })

  it('uses the first directory holding a matching Markdown prompt across overlays', async () => {
    const app = await mkdtemp(join(root, 'overlay-app-'))
    const base = await mkdtemp(join(root, 'overlay-base-'))
    await mkdir(join(app, 'prompts'), { recursive: true })
    await mkdir(join(base, 'prompts'), { recursive: true })
    await writeFile(join(app, 'prompts/shared.md'), 'From app.\n')
    await writeFile(join(base, 'prompts/shared.md'), 'From base.\n')
    await writeFile(join(base, 'prompts/inherited.md'), 'Only in base.\n')

    await expect(
      loadMarkdownPrompts([app, base], await discoverDefinitions([app, base])),
    ).resolves.toEqual([
      {
        name: 'inherited',
        title: 'Inherited',
        file: 'prompts/inherited.md',
        text: 'Only in base.',
      },
      {
        name: 'shared',
        title: 'Shared',
        file: 'prompts/shared.md',
        text: 'From app.',
      },
    ])
  })

  it.each([
    ['invalid YAML', { 'x.md': '---\nname: [\n---\nBody' }, 'its frontmatter is not valid YAML'],
    [
      'unclosed frontmatter',
      { 'x.md': '---\nname: x\nBody' },
      'its frontmatter is missing a closing `---` line',
    ],
    [
      'an unknown key',
      { 'x.md': '---\narguments: []\n---\nBody' },
      '`arguments` is not a prompt field',
    ],
    ['a non-string value', { 'x.md': '---\ntitle: 3\n---\nBody' }, '`title` must be a string'],
    ['a blank name', { 'x.md': '---\nname: "   "\n---\nBody' }, '`name` must not be empty'],
    [
      'an empty description',
      { 'x.md': '---\ndescription: ""\n---\nBody' },
      '`description` must not be empty',
    ],
    ['an empty body', { 'x.md': '---\ntitle: X\n---\n\n  \n' }, 'its body is empty'],
    [
      'a name another Markdown prompt has',
      { 'a.md': '---\nname: x\n---\nA', 'x.md': 'X' },
      'its name "x" is taken by "prompts/a.md"',
    ],
  ])('fails the build on %s', async (_label, files, problem) => {
    await expect(load(files)).rejects.toThrow(
      expect.objectContaining({
        id: 'mcp.INVALID_PROMPT',
        message: expect.stringContaining(problem),
      }),
    )
  })

  it('fails the build on a name a module prompt has', async () => {
    await expect(load({ 'x.md': 'X' }, ['x.ts'])).rejects.toThrow(
      'Prompt "prompts/x.md" is invalid: its name "x" is taken by "prompts/x.ts"',
    )
  })
})
