import { readFile } from 'node:fs/promises'
import { configError } from '../runtime/errors.ts'
import { parseFrontmatter } from '../runtime/skills.ts'
import { discoverMarkdownPrompts } from './discover.ts'
import type { DiscoveredDefinition } from './discover.ts'

// `arguments` and the rest stay free for later versions of the format.
const KEYS = new Set(['name', 'title', 'description'])

/** A `prompts/*.md` file read from disk, ready to be inlined into the generated registry. */
export interface LoadedPrompt {
  name: string
  title: string
  description?: string
  file: string
  group?: string
  /** The body after the frontmatter, served verbatim as one user message. */
  text: string
}

/**
 * Read every Markdown prompt under the definitions roots and check it, so a
 * broken prompt fails the build rather than a client's request.
 */
export async function loadMarkdownPrompts(
  dir: readonly string[],
  definitions: readonly DiscoveredDefinition[],
): Promise<LoadedPrompt[]> {
  const prompts = await Promise.all(
    (await discoverMarkdownPrompts(dir)).map(async ({ path, file, group, name, title }) => {
      const fail = (problem: string) =>
        configError('mcp.INVALID_PROMPT', `Prompt ${JSON.stringify(file)} is invalid: ${problem}`)
      let parsed: Awaited<ReturnType<typeof parseFrontmatter>>
      try {
        parsed = await parseFrontmatter(await readFile(path, 'utf8'))
      } catch (error) {
        throw fail(`its frontmatter is not valid YAML: ${(error as Error).message}`)
      }
      if (parsed.frontmatter === undefined && /^---(?:\r?\n|$)/.test(parsed.body))
        throw fail('its frontmatter is missing a closing `---` line')
      // No frontmatter, or an empty one, which YAML reads as `null`.
      const frontmatter = parsed.frontmatter ?? {}
      if (typeof frontmatter !== 'object' || Array.isArray(frontmatter))
        throw fail('its frontmatter must be a YAML mapping')
      const fields: Record<string, string> = {}
      for (const [key, value] of Object.entries(frontmatter)) {
        if (!KEYS.has(key))
          throw fail(`\`${key}\` is not a prompt field. Use \`name\`, \`title\` or \`description\``)
        if (typeof value !== 'string') throw fail(`\`${key}\` must be a string`)
        if (!value.trim()) throw fail(`\`${key}\` must not be empty`)
        fields[key] = value
      }
      const text = parsed.body
        .replace(/\r\n?/g, '\n')
        .replace(/^(?:[ \t]*\n)+/, '')
        .trimEnd()
      if (!text) throw fail('its body is empty')
      return { name, title, ...fields, file, ...(group ? { group } : {}), text }
    }),
  )

  const taken = new Map(
    definitions.filter(({ dir }) => dir === 'prompts').map(({ name, file }) => [name, file]),
  )
  for (const prompt of prompts) {
    const other = taken.get(prompt.name)
    if (other)
      throw configError(
        'mcp.INVALID_PROMPT',
        `Prompt ${JSON.stringify(prompt.file)} is invalid: its name ${JSON.stringify(prompt.name)} is taken by ${JSON.stringify(other)}`,
      )
    taken.set(prompt.name, prompt.file)
  }
  return prompts
}

/** A registry entry that defines the prompt with its body inlined, after the module prompts. */
export function renderMarkdownPrompt({ text, description, ...source }: LoadedPrompt): string {
  const definition =
    description === undefined ? '' : `description: ${JSON.stringify(description)}, `
  return `  fromFile(defineMcpPrompt({ ${definition}handler: () => ${JSON.stringify(text)} }), ${JSON.stringify(source)}),`
}
