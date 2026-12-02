/** Newest first, the order the version menu lists them in. */
export const DOCS_VERSIONS = [
  {
    /** URL prefix and menu key. */
    slug: '1.x',
    label: 'v1.x',
    /** Branch whose `apps/docs/content` holds this version's pages. */
    branch: 'v1',
    /** Content collection holding them; only the branch this site deploys from may use Docus' `docs`. */
    collection: 'docs_1x',
    /** Content collection holding the agent skills from the branch's `apps/docs/skills`. */
    skillsCollection: 'skills_1x',
    /** npm dist-tag of `@nuxtjs/mcp-toolkit` this version documents. */
    distTag: 'beta',
    /** Not released yet: reachable, but kept out of search engines and the sitemap. */
    prerelease: true,
  },
  { slug: '0.x', label: 'v0.x', branch: 'main', collection: 'docs', skillsCollection: 'skills_0x', distTag: 'latest', prerelease: false },
] as const

/** The branch this file is on (`main` on main, `v1` on v1): its version is read from this checkout, every other version is cloned. */
export const LOCAL_DOCS_BRANCH: DocsVersion['branch'] = 'main'

export type DocsVersion = typeof DOCS_VERSIONS[number]

/** The version unprefixed URLs redirect to and the landing page links to. */
export const DEFAULT_DOCS_VERSION: DocsVersion = DOCS_VERSIONS[1]

export function getDocsVersion(path: string): DocsVersion | undefined {
  const slug = path.split('/')[1]
  return DOCS_VERSIONS.find(version => version.slug === slug)
}

export function versionPath(version: DocsVersion, path: string): string {
  return `/${version.slug}${path === '/' ? '' : path}`
}
