import { readFile } from 'node:fs/promises'
import { join } from 'pathe'
import { configError } from '../runtime/errors.ts'
import { frontmatterProblem, parseSkillFrontmatter } from '../runtime/skills.ts'
import { discoverSkills } from './discover.ts'

const MAX_FILES = 512
const MAX_BYTES = 16 * 1024 * 1024

/** A skill read from disk, ready to be inlined into the generated registry. */
export interface LoadedSkill {
  path: string
  frontmatter: unknown
  /** Text when the bytes are UTF-8 that decodes back to the same bytes, otherwise base64. */
  files: Record<string, { text: string } | { base64: string }>
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function asText(bytes: Uint8Array): string | undefined {
  try {
    return utf8.decode(bytes)
  } catch {
    return undefined
  }
}

/**
 * Read every skill under the endpoint's `skills/` directories and check it, so
 * a broken skill fails the build rather than a client's request.
 */
export async function loadSkills(dir: string | readonly string[]): Promise<LoadedSkill[]> {
  return Promise.all(
    (await discoverSkills(dir)).map(async (skill) => {
      const fail = (problem: string) =>
        configError(
          'mcp.INVALID_SKILL',
          `Skill ${JSON.stringify(skill.path)} is invalid: ${problem}`,
        )
      if (skill.files.length > MAX_FILES) throw fail(`it has more than ${MAX_FILES} files`)
      const contents = await Promise.all(
        skill.files.map(
          async (file) => [file, new Uint8Array(await readFile(join(skill.dir, file)))] as const,
        ),
      )
      if (contents.reduce((total, [, bytes]) => total + bytes.byteLength, 0) > MAX_BYTES)
        throw fail('it is larger than 16 MiB')
      const markdown = asText(contents.find(([file]) => file === 'SKILL.md')![1])
      if (markdown === undefined) throw fail('SKILL.md is not UTF-8 text')
      let frontmatter: unknown
      try {
        frontmatter = await parseSkillFrontmatter(markdown)
      } catch (error) {
        throw fail(`its frontmatter is not valid YAML: ${(error as Error).message}`)
      }
      const problem = frontmatterProblem(frontmatter, skill.path)
      if (problem) throw fail(problem)
      return {
        path: skill.path,
        frontmatter,
        files: Object.fromEntries(
          contents.map(([file, bytes]) => {
            const text = asText(bytes)
            return [
              file,
              text === undefined ? { base64: Buffer.from(bytes).toString('base64') } : { text },
            ]
          }),
        ),
      }
    }),
  )
}

/** The registry's `skills` export: each skill's files inlined, its frontmatter already parsed. */
export function renderSkills(skills: readonly LoadedSkill[]): string {
  if (!skills.length) return 'export const skills = []'
  const binary = skills.some((skill) =>
    Object.values(skill.files).some((content) => 'base64' in content),
  )
  const entries = skills.map((skill) => {
    const files = Object.entries(skill.files)
      .map(
        ([file, content]) =>
          `      ${JSON.stringify(file)}: ${'text' in content ? JSON.stringify(content.text) : `fromBase64(${JSON.stringify(content.base64)})`},`,
      )
      .join('\n')
    return `  {
    path: ${JSON.stringify(skill.path)},
    files: {
${files}
    },
    [Symbol.for('nitro-mcp-toolkit.skill.frontmatter')]: ${JSON.stringify(skill.frontmatter)},
  },`
  })
  return [
    ...(binary
      ? ['const fromBase64 = (value) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))']
      : []),
    `export const skills = [\n${entries.join('\n')}\n]`,
  ].join('\n\n')
}
