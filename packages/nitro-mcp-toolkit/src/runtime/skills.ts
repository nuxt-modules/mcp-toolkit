import { HTTPError } from 'h3'
import { McpError } from './errors.ts'
import { defineMcpExtension } from './extension.ts'
import { defineMcpResource } from './resource.ts'
import type { H3Event } from 'h3'
import type { McpResource } from './definition.ts'
import type { McpExtension, McpJsonValue } from './extension.ts'
import type { ReadResourceResult, ResourceDescriptor } from './spec.ts'

/** The skills extension's identifier (SEP-2640). */
export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills'

/**
 * One skill: a directory of files with a `SKILL.md` at its root, as the Agent
 * Skills specification describes it.
 */
export interface McpSkill {
  /**
   * Where the skill lives, `/`-separated, such as `code-review` or
   * `acme/billing/refunds`. Its last segment must be the `name` in the
   * `SKILL.md` frontmatter. Served as `skill://<path>/SKILL.md`.
   */
  path: string
  /** Files by path relative to the skill, such as `SKILL.md` or `references/checklist.md`. */
  files: Record<string, string | Uint8Array>
}

type Awaitable<T> = T | Promise<T>

/** The skills an endpoint serves: a fixed list, or the list for the current caller. */
export type McpSkills = readonly McpSkill[] | ((event: H3Event) => Awaitable<readonly McpSkill[]>)

/**
 * Frontmatter the build already parsed, set by the generated registry so the
 * runtime only loads a YAML parser for skills it receives as text.
 *
 * @internal
 */
export const SKILL_FRONTMATTER = Symbol.for('nitro-mcp-toolkit.skill.frontmatter')

type Frontmatter = { [key: string]: McpJsonValue }

interface SkillEntry {
  uri: string
  frontmatter: Frontmatter
  resources: { uri: string; digest: string; size: number }[]
}

interface ServedFile {
  uri: string
  name: string
  mimeType: string
  bytes: Uint8Array
  text?: string
}

interface PreparedSkill {
  root: string
  entry: SkillEntry
  files: ServedFile[]
}

interface Served {
  skills: PreparedSkill[]
  byUri: Map<string, PreparedSkill>
  files: Map<string, ServedFile>
}

const INVALID_PARAMS = -32602
const PAGE_SIZE = 100
const CACHE = { ttlMs: 0, cacheScope: 'private' } as const
const DIRECTORY = 'inode/directory'
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const MIME_TYPES: Record<string, string> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  html: 'text/html',
  css: 'text/css',
  csv: 'text/csv',
  xml: 'application/xml',
  js: 'text/javascript',
  mjs: 'text/javascript',
  ts: 'text/typescript',
  py: 'text/x-python',
  sh: 'text/x-shellscript',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
}

function invalidSkill(path: string, problem: string): McpError {
  return new McpError({ message: `Skill ${JSON.stringify(path)} is invalid: ${problem}` })
}

/** `/`-separated segments with no empty, `.` or `..` one; `undefined` when `path` is not. */
function segments(path: string): string[] | undefined {
  const parts = path.split('/')
  return parts.every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'))
    ? parts
    : undefined
}

function uriOf(parts: readonly string[]): string {
  return `skill://${parts.map(encodeURIComponent).join('/')}`
}

/**
 * The YAML frontmatter of a `SKILL.md`, as JSON. Parsed with the JSON schema,
 * so a value such as `2026-01-01` stays the string it is in the file.
 *
 * @internal Shared with the build.
 */
export async function parseSkillFrontmatter(markdown: string): Promise<unknown> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)
  if (!match) return undefined
  const { parseYaml } = await import('comark/utils/yaml')
  return parseYaml(match[1]!)
}

/**
 * What the Agent Skills specification requires of the frontmatter, or the
 * problem with it.
 *
 * @internal Shared with the build.
 */
export function frontmatterProblem(frontmatter: unknown, path: string): string | undefined {
  if (typeof frontmatter !== 'object' || frontmatter === null || Array.isArray(frontmatter))
    return 'SKILL.md must start with YAML frontmatter between `---` lines'
  const { name, description } = frontmatter as Record<string, unknown>
  if (typeof name !== 'string' || !NAME.test(name) || name.length > 64)
    return '`name` must be 1 to 64 lowercase letters, digits and single hyphens'
  if (name !== path.split('/').at(-1))
    return `\`name\` is ${JSON.stringify(name)}, but must match the skill's directory`
  if (typeof description !== 'string' || !description.trim() || description.length > 1024)
    return '`description` must be a non-empty string of at most 1024 characters'
  return undefined
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))
  return `sha256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

function mimeTypeOf(file: string, text: boolean): string {
  const extension = file.includes('.') ? file.slice(file.lastIndexOf('.') + 1).toLowerCase() : ''
  return MIME_TYPES[extension] ?? (text ? 'text/plain' : 'application/octet-stream')
}

async function prepare(skill: McpSkill): Promise<PreparedSkill> {
  const parts = segments(skill.path)
  if (!parts) throw invalidSkill(skill.path, '`path` must be `/`-separated names')
  const markdown = skill.files['SKILL.md']
  if (typeof markdown !== 'string') throw invalidSkill(skill.path, 'it has no SKILL.md text')
  const frontmatter =
    SKILL_FRONTMATTER in skill
      ? (skill[SKILL_FRONTMATTER] as Frontmatter)
      : await parseSkillFrontmatter(markdown)
  const problem = frontmatterProblem(frontmatter, skill.path)
  if (problem) throw invalidSkill(skill.path, problem)

  const root = uriOf(parts)
  const encoder = new TextEncoder()
  const files = await Promise.all(
    Object.entries(skill.files)
      .sort(([a], [b]) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a.localeCompare(b)))
      .map(async ([file, content]): Promise<ServedFile & { digest: string }> => {
        const fileParts = segments(file)
        if (!fileParts) throw invalidSkill(skill.path, `${JSON.stringify(file)} is not a file path`)
        const text = typeof content === 'string'
        const bytes = text ? encoder.encode(content) : content
        return {
          uri: uriOf([...parts, ...fileParts]),
          name: fileParts.at(-1)!,
          mimeType: mimeTypeOf(file, text),
          bytes,
          ...(text ? { text: content } : {}),
          digest: await sha256(bytes),
        }
      }),
  )

  return {
    root,
    entry: {
      uri: files[0]!.uri,
      frontmatter: frontmatter as Frontmatter,
      resources: files.map(({ uri, digest, bytes }) => ({ uri, digest, size: bytes.byteLength })),
    },
    files,
  }
}

function serve(skills: PreparedSkill[]): Served {
  const byUri = new Map<string, PreparedSkill>()
  const files = new Map<string, ServedFile>()
  for (const skill of skills) {
    if (byUri.has(skill.entry.uri))
      throw new McpError({ message: `Two skills are served at ${skill.root}` })
    byUri.set(skill.entry.uri, skill)
    for (const file of skill.files) files.set(file.uri, file)
  }
  return { skills, byUri, files }
}

/** The direct children of directory `uri`, or `undefined` when it is not one. */
function childrenOf(served: Served, uri: string): ResourceDescriptor[] | undefined {
  if (!served.skills.some(({ root }) => uri === root || uri.startsWith(`${root}/`))) return
  const prefix = `${uri}/`
  const children = new Map<string, ResourceDescriptor>()
  for (const file of served.files.values()) {
    if (!file.uri.startsWith(prefix)) continue
    const [next, ...rest] = file.uri.slice(prefix.length).split('/')
    const child = `${prefix}${next}`
    if (children.has(child)) continue
    children.set(
      child,
      rest.length
        ? { uri: child, name: decodeURIComponent(next!), mimeType: DIRECTORY }
        : { uri: child, name: file.name, mimeType: file.mimeType, size: file.bytes.byteLength },
    )
  }
  return children.size ? [...children.values()] : undefined
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function cursorOffset(cursor: unknown, total: number): number {
  if (cursor === undefined) return 0
  const offset = typeof cursor === 'string' && /^\d+$/.test(cursor) ? Number(cursor) : Number.NaN
  if (!(offset >= 0 && offset <= total))
    throw new McpError({ code: INVALID_PARAMS, message: 'Invalid cursor' })
  return offset
}

function uriParam(params: Record<string, unknown> | undefined): string {
  const uri = params?.uri
  if (typeof uri !== 'string' || !uri)
    throw new McpError({ code: INVALID_PARAMS, message: 'Missing or invalid "uri" parameter' })
  return uri
}

/**
 * The skills extension and the `skill://` resource template that serves its
 * files, for the skills an endpoint was given.
 *
 * @internal
 */
export function skillsFeature(skills: McpSkills): {
  extension: McpExtension
  resource: McpResource
} {
  const prepared = new WeakMap<McpSkill, Promise<PreparedSkill>>()
  const perRequest = new WeakMap<H3Event, Promise<Served>>()
  const prepareOnce = (skill: McpSkill) => {
    let entry = prepared.get(skill)
    if (!entry) {
      entry = prepare(skill)
      prepared.set(skill, entry)
    }
    return entry
  }
  const resolve = async (event: H3Event) =>
    serve(
      await Promise.all(
        (typeof skills === 'function' ? await skills(event) : skills).map(prepareOnce),
      ),
    )
  const servedFor = (event: H3Event) => {
    let served = perRequest.get(event)
    if (!served) {
      served = resolve(event)
      perRequest.set(event, served)
    }
    return served
  }

  const extension = defineMcpExtension({
    id: SKILLS_EXTENSION,
    settings: { directoryRead: true },
    methods: {
      'skills/list': async (params, event) => {
        const { skills } = await servedFor(event)
        const offset = cursorOffset(params?.cursor, skills.length)
        const next = offset + PAGE_SIZE
        return {
          skills: skills.slice(offset, next).map(({ entry }) => entry),
          ...(next < skills.length ? { nextCursor: String(next) } : {}),
          ...CACHE,
        }
      },
      'skills/get': async (params, event) => {
        const uri = uriParam(params)
        const skill = (await servedFor(event)).byUri.get(uri)
        if (!skill)
          throw new McpError({ code: INVALID_PARAMS, message: `No skill is served at ${uri}` })
        return { skill: skill.entry, ...CACHE }
      },
      'resources/directory/read': async (params, event) => {
        const uri = uriParam(params)
        const children = childrenOf(await servedFor(event), uri)
        if (!children)
          throw new McpError({
            code: INVALID_PARAMS,
            message: `${uri} is not a directory resource`,
          })
        const offset = cursorOffset(params?.cursor, children.length)
        const next = offset + PAGE_SIZE
        return {
          resources: children.slice(offset, next),
          ...(next < children.length ? { nextCursor: String(next) } : {}),
          ...CACHE,
        }
      },
    },
  })

  const resource = defineMcpResource({
    name: SKILLS_EXTENSION,
    title: 'Skills',
    uriTemplate: 'skill://{+path}',
    cache: CACHE,
    list: async (event) =>
      (await servedFor(event)).skills.map(({ entry }) => ({
        uri: entry.uri,
        name: String(entry.frontmatter.name),
        description: String(entry.frontmatter.description),
        mimeType: 'text/markdown',
      })),
    handler: async (url, _variables, event): Promise<ReadResourceResult> => {
      const file = (await servedFor(event)).files.get(url.href)
      if (!file) throw new HTTPError({ status: 404, message: 'Resource not found' })
      return {
        contents: [
          file.text === undefined
            ? { uri: file.uri, mimeType: file.mimeType, blob: toBase64(file.bytes) }
            : { uri: file.uri, mimeType: file.mimeType, text: file.text },
        ],
      }
    },
  })

  return { extension, resource }
}
