const EXTENSIONS = ['ts', 'js', 'mts', 'mjs']
/** The module files the conventions pick up, as a glob and as a test. */
export const MODULE_GLOB = `{${EXTENSIONS.join(',')}}`
export const MODULE_FILE_RE = new RegExp(`\\.(?:${EXTENSIONS.join('|')})$`)
const DEFINITION_FILE_RE = new RegExp(`\\.(?:${[...EXTENSIONS, 'md'].join('|')})$`)

function kebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase()
}

function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (character) => character.toUpperCase())
}

/**
 * The name and title a filename implies: `list-documentation.ts` becomes
 * `list-documentation` and `List Documentation`, as does `list-documentation.md`.
 */
export function identityFromFilename(filename: string): { name: string; title: string } {
  const stem = filename.replace(DEFINITION_FILE_RE, '')

  return { name: kebabCase(stem), title: titleCase(stem) }
}

const STARTER_NAMES = new Set(['nuxt-app', 'nitro-app'])

/**
 * The server name a project's package implies: `@acme/shop` serves as `shop`
 * and, beside other servers, `/admin/mcp` as `shop-admin`. A starter's
 * untouched name implies nothing.
 */
export function serverNameFromPackage(
  packageName: string | undefined,
  route: string,
  routes: readonly string[],
): string | undefined {
  const base = packageName?.replace(/^@[^/]+\//, '')
  if (!base || STARTER_NAMES.has(base)) return undefined
  if (routes.length < 2) return base

  const suffix = route
    .split('/')
    .filter((segment) => segment && segment !== 'mcp')
    .join('-')
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
  return suffix ? `${base}-${suffix}` : base
}
