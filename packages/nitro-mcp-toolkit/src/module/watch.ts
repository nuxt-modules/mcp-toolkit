import { existsSync } from 'node:fs'
import { stat, watch } from 'node:fs/promises'
// `fs.watch` is the one caller that must be handed the platform's own
// separators: on Windows libuv compares the paths it reports against the one it
// was given and aborts the process when they differ, so a `/` here would take
// the whole dev server down. Everything else stays on `pathe`, since the paths
// we compare against come from a glob.
import { normalize as nativePath } from 'node:path'
import { basename, dirname, extname, join, resolve, sep } from 'pathe'
import {
  DEFINITION_DIRS,
  discoverDefinitions,
  discoverExtensions,
  discoverMarkdownPrompts,
  discoverServerConfig,
  discoverSkills,
  isExtensionsFile,
  isServerConfigFile,
} from './discover.ts'
import { MODULE_FILE_RE } from './naming.ts'
import type { McpNitro, McpNitroHost } from './nitro.ts'

/** Long enough for a `mkdir -p` and the writes that follow it to land together. */
const SETTLE_MS = 50

/** The deepest ancestor that exists, so a directory created later is still seen. */
function watchableRoot(dir: string): string {
  let candidate = dir

  while (!existsSync(candidate)) {
    const parent = dirname(candidate)

    if (parent === candidate) return candidate

    candidate = parent
  }

  return candidate
}

/**
 * Whether a path could change what is served: the extensions file, a definition
 * file in one of the three directories, or a directory on the way to one of
 * them. A directory counts because it can arrive with its files already inside
 * — a moved folder reports only itself, and on Linux a recursive watch attaches
 * to a new subdirectory too late to report what was written into it.
 */
function couldChangeServed(dir: string, path: string, scope: WatchScope): boolean {
  if (isInlined(dir, path, scope)) return true
  if (scope === 'skills') return false

  if (extname(path) && !MODULE_FILE_RE.test(path)) return false

  if (isExtensionsFile(dir, path) || isServerConfigFile(dir, path)) return true

  return DEFINITION_DIRS.some((definitionDir) => isUnder(join(dir, definitionDir), path))
}

/** A definitions root, or a skill folder named in module options. */
type WatchScope = 'definitions' | 'skills'

function skillsOf(dir: string, scope: WatchScope): string {
  return scope === 'skills' ? dir : join(dir, 'skills')
}

/** Skill files and Markdown prompts are inlined rather than imported, so an edit needs a rebuild too. */
function isInlined(dir: string, path: string, scope: WatchScope): boolean {
  return (
    isUnder(skillsOf(dir, scope), path) ||
    (scope === 'definitions' && extname(path) === '.md' && isUnder(join(dir, 'prompts'), path))
  )
}

/** Whether `path` is `scanned`, inside it, or a directory on the way to it. */
function isUnder(scanned: string, path: string): boolean {
  return (
    path === scanned || path.startsWith(`${scanned}${sep}`) || scanned.startsWith(`${path}${sep}`)
  )
}

/**
 * What the generated modules would import, as one string to compare against.
 * Skill files and Markdown prompts are inlined rather than imported, so their
 * edit times count too.
 */
async function served(dir: string, scope: WatchScope): Promise<string> {
  const definitionsOnly = <T>(scan: () => Promise<T[]>) =>
    scope === 'skills' ? Promise.resolve([]) : scan()
  const [definitions, plugins, config, skills, prompts] = await Promise.all([
    definitionsOnly(() => discoverDefinitions(dir)),
    definitionsOnly(() => discoverExtensions(dir)),
    definitionsOnly(() => discoverServerConfig(dir)),
    discoverSkills([skillsOf(dir, scope)]),
    definitionsOnly(() => discoverMarkdownPrompts(dir)),
  ])
  const inlinedFiles = await Promise.all(
    [
      ...skills.flatMap((skill) => skill.files.map((file) => join(skill.dir, file))),
      ...prompts.map((prompt) => prompt.path),
    ].map(async (path) => {
      const stats = await stat(path).catch(() => undefined)
      return `${path}@${stats?.mtimeMs}:${stats?.size}`
    }),
  )

  return [
    ...definitions.map((definition) => definition.file),
    ...plugins.map((path) => basename(path)),
    ...config.map((path) => basename(path)),
    ...inlinedFiles,
  ].join('|')
}

/**
 * Rebuild when a definition file appears or disappears.
 *
 * Edits to a file already in the registry reach the bundler through its import,
 * but a new file is imported by nothing yet — the registry has to be generated
 * again before anything can see it.
 *
 * What an event names is only a hint that something moved: the decision comes
 * from scanning again and comparing, so a missed event costs nothing as long as
 * some later one arrives, and a spurious one costs no rebuild.
 */
export function watchDefinitions(
  nitro: McpNitro,
  dir: string,
  reload: McpNitroHost['reload'],
  scope: WatchScope = 'definitions',
): void {
  const controller = new AbortController()

  nitro.hooks.hook('close', () => controller.abort())

  // Taken in this turn, before setup returns: a glob after the IIFE yields
  // would already include files created in that gap, and a later scan would
  // look unchanged — the registry generated at setup would stay empty.
  const startedEmpty = !existsSync(dir)

  void (async () => {
    let generated = startedEmpty ? '' : await served(dir, scope)

    const reloadIfChanged = async (): Promise<void> => {
      await new Promise((settle) => setTimeout(settle, SETTLE_MS))

      const current = await served(dir, scope)

      if (current === generated) return

      generated = current

      await reload()
    }

    try {
      while (!controller.signal.aborted) {
        const root = watchableRoot(dir)
        const inside = root === dir
        const round = new AbortController()
        // Watching an ancestor recursively would register a watch for every
        // directory under it, node_modules included, to learn one name.
        const events = watch(nativePath(root), {
          recursive: inside,
          signal: AbortSignal.any([controller.signal, round.signal]),
        })[Symbol.asyncIterator]()
        // The watch is attached by the first `next()`, not by `watch()`: request
        // it before looking, or a change in between would report no event.
        let next = events.next()

        if (inside) await reloadIfChanged()

        // Ancestors can report directory creation as `change`, without a `rename`.
        while (inside || watchableRoot(dir) === root) {
          const { done, value } = await next

          if (done) break

          // `rename` is what an added or removed file reports; `change` is an edit,
          // which only matters for inlined files, since nothing imports them.
          const changed = value.filename ? resolve(root, value.filename) : undefined
          if (
            inside &&
            changed &&
            (value.eventType === 'rename' || isInlined(dir, changed, scope)) &&
            couldChangeServed(dir, changed, scope)
          ) {
            await reloadIfChanged()
          }

          next = events.next()
        }

        // Leaving an ancestor leaves a request pending, which aborting rejects.
        round.abort()
        await next.catch((error: unknown) => {
          if (!(error instanceof Error && error.name === 'AbortError')) throw error
        })
      }
    } catch (error) {
      if (controller.signal.aborted) return

      nitro.logger.warn(
        `[mcp] Stopped watching ${dir} for new definitions; restart to pick them up.`,
        error,
      )
    }
  })()
}
