// `pathe` rather than `node:path`: these paths end up in generated code, in log
// lines and in comparisons against glob results, all of which want `/` — which
// is what tinyglobby returns on Windows too.
import { basename, dirname, join, relative } from 'pathe'
import { glob } from 'tinyglobby'
import { identityFromFilename, MODULE_FILE_RE, MODULE_GLOB } from './naming.ts'

/** The directories the convention reserves, in listing order. */
export const DEFINITION_DIRS = ['tools', 'resources', 'prompts', 'events'] as const

export type DefinitionDir = (typeof DEFINITION_DIRS)[number]
export type DefinitionFiles = Partial<Record<DefinitionDir, readonly string[]>>

/** A definition file, and everything its path says about the definition. */
export interface DiscoveredDefinition {
  /** Which of the three directories it was found in. */
  dir: DefinitionDir
  /** Absolute path, what the generated registry imports. */
  path: string
  /** Path relative to the scanned directory, e.g. `tools/admin/purge.ts`. */
  file: string
  /** Subdirectory below the kind — `admin` above, absent at the top level. */
  group?: string
  /** Derived from the filename; a definition that names itself still wins. */
  name: string
  title: string
}

/**
 * Find every definition file under `dir`. Results are sorted, so the registry
 * generated from an unchanged tree is byte-identical between builds.
 */
export async function discoverDefinitions(
  dir: string | readonly string[],
  include: DefinitionFiles = {},
): Promise<DiscoveredDefinition[]> {
  const roots = typeof dir === 'string' ? [dir] : dir
  const layers = await Promise.all(roots.map(discoverDirectory))
  const definitions = new Map<string, DiscoveredDefinition>()
  for (const layer of layers.reverse()) {
    for (const definition of layer) definitions.set(definition.file, definition)
  }

  return [
    ...[...definitions.values()].sort(
      (a, b) =>
        DEFINITION_DIRS.indexOf(a.dir) - DEFINITION_DIRS.indexOf(b.dir) ||
        a.file.localeCompare(b.file),
    ),
    ...DEFINITION_DIRS.flatMap((kind) =>
      (include[kind] ?? []).map((path) => ({
        dir: kind,
        path,
        file: `${kind}/${basename(path)}`,
        ...identityFromFilename(basename(path)),
      })),
    ),
  ]
}

async function discoverDirectory(dir: string): Promise<DiscoveredDefinition[]> {
  const perDir = await Promise.all(
    DEFINITION_DIRS.map(async (definitionDir) => {
      const root = join(dir, definitionDir)
      const paths = await glob(`**/*.${MODULE_GLOB}`, {
        cwd: root,
        absolute: true,
        onlyFiles: true,
        expandDirectories: false,
        ignore: ['**/*.d.ts'],
      })

      return paths
        .map((path) => describe(definitionDir, root, path))
        .sort((a, b) => a.file.localeCompare(b.file))
    }),
  )

  return perDir.flat()
}

/**
 * Every Markdown prompt under `<dir>/prompts/`, subdirectories included. The
 * first root holding a file wins, as it does for module definitions.
 */
export async function discoverMarkdownPrompts(
  dir: string | readonly string[],
): Promise<DiscoveredDefinition[]> {
  const prompts = new Map<string, DiscoveredDefinition>()
  for (const root of typeof dir === 'string' ? [dir] : dir) {
    const base = join(root, 'prompts')
    const paths = await glob('**/*.md', {
      cwd: base,
      absolute: true,
      onlyFiles: true,
      expandDirectories: false,
    })
    for (const path of paths) {
      const prompt = describe('prompts', base, path)
      if (!prompts.has(prompt.file)) prompts.set(prompt.file, prompt)
    }
  }
  return [...prompts.values()].sort((a, b) => a.file.localeCompare(b.file))
}

/** A skill under `<dir>/skills/`: the directory of a `SKILL.md`, and every file it owns. */
export interface DiscoveredSkill {
  /** Path under `skills/`, such as `acme/billing/refunds`. */
  path: string
  /** Absolute path of the skill's directory. */
  dir: string
  /** Paths relative to `dir`, sorted. A nested skill's files belong to it, not to this one. */
  files: string[]
}

/** The skill folders an endpoint serves: `skills/` in each definitions root, then `extra`, in priority order. */
export function skillFolders(
  dir: string | readonly string[],
  extra: readonly string[] = [],
): string[] {
  return [...(typeof dir === 'string' ? [dir] : dir).map((root) => join(root, 'skills')), ...extra]
}

/**
 * Find every skill in `folders`, each a directory such as `server/mcp/skills`.
 * A directory holding a `SKILL.md` is a skill, and a file belongs to the
 * deepest skill containing it. The first folder holding a skill path wins.
 */
export async function discoverSkills(folders: readonly string[]): Promise<DiscoveredSkill[]> {
  const skills = new Map<string, DiscoveredSkill>()
  for (const base of folders) {
    const paths = (
      await glob('**/*', { cwd: base, onlyFiles: true, expandDirectories: false })
    ).sort((a, b) => a.localeCompare(b))
    const owners = paths
      .filter((path) => basename(path) === 'SKILL.md')
      .map((path) => dirname(path))
      .filter((path) => path !== '.')
      // Deepest first, so a nested skill claims its own files.
      .sort((a, b) => b.length - a.length)
    const found = new Map<string, DiscoveredSkill>(
      owners.map((path) => [path, { path, dir: join(base, path), files: [] }]),
    )
    for (const path of paths) {
      const owner = owners.find((candidate) => path.startsWith(`${candidate}/`))
      if (owner) found.get(owner)!.files.push(relative(owner, path))
    }
    for (const [path, skill] of found) if (!skills.has(path)) skills.set(path, skill)
  }
  return [...skills.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/**
 * The optional extensions file beside the three directories, `extensions.ts` or
 * its former name `plugins.ts`. Its default export is installed on the
 * endpoint, which is how an extension reaches a `mcp()` server: the module
 * carries only this path, never the extensions.
 *
 * Sorted, and every match is returned — two of them is a configuration error,
 * reported where it can name the route rather than swallowed here.
 */
export function discoverExtensions(dir: string | readonly string[]): Promise<string[]> {
  return discoverRootFile(dir, '{extensions,plugins}')
}

export function discoverServerConfig(dir: string | readonly string[]): Promise<string[]> {
  return discoverRootFile(dir, 'index')
}

async function discoverRootFile(
  dir: string | readonly string[],
  name: '{extensions,plugins}' | 'index',
): Promise<string[]> {
  if (typeof dir !== 'string') {
    for (const root of dir) {
      const files = await discoverRootFile(root, name)
      if (files.length) return files
    }
    return []
  }

  const paths = await glob(`${name}.${MODULE_GLOB}`, {
    cwd: dir,
    absolute: true,
    onlyFiles: true,
    expandDirectories: false,
  })

  return paths.sort((a, b) => a.localeCompare(b))
}

const EXTENSIONS_FILE_RE = new RegExp(`^(?:extensions|plugins)${MODULE_FILE_RE.source}`)
const SERVER_CONFIG_RE = new RegExp(`^index${MODULE_FILE_RE.source}`)

/** Whether `path` is the extensions file of the directory scanned at `dir`. */
export function isExtensionsFile(dir: string, path: string): boolean {
  return dirname(path) === dir && EXTENSIONS_FILE_RE.test(basename(path))
}

export function isServerConfigFile(dir: string, path: string): boolean {
  return dirname(path) === dir && SERVER_CONFIG_RE.test(basename(path))
}

function describe(dir: DefinitionDir, root: string, path: string): DiscoveredDefinition {
  const inDir = relative(root, path)
  const group = dirname(inDir)

  return {
    dir,
    path,
    file: `${dir}/${inDir}`,
    ...(group === '.' ? {} : { group }),
    ...identityFromFilename(basename(inDir)),
  }
}
