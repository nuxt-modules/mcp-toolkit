/** Newest first, the order the version menu lists them in. */
export const DOCS_VERSIONS = [
  {
    /** URL prefix and menu key. */
    slug: '1.x',
    label: 'v1.x',
    /** Branch whose `apps/docs/content` holds this version's pages. */
    branch: 'main',
    /** Content collection holding them; only the branch this site deploys from may use Docus' `docs`. */
    collection: 'docs',
    /** Content collection holding the agent skills from the branch's `apps/docs/skills`. */
    skillsCollection: 'skills_1x',
    /** npm dist-tag of `@nuxtjs/mcp-toolkit` this version documents. */
    distTag: 'latest',
    /** Not released yet: reachable, but kept out of search engines and the sitemap. */
    prerelease: false,
  },
  { slug: '0.x', label: 'v0.x', branch: 'v0', collection: 'docs_0x', skillsCollection: 'skills_0x', distTag: '0x', prerelease: false },
] as const

/** The branch this file is on: its version is read from this checkout, every other version is cloned. */
export const LOCAL_DOCS_BRANCH: DocsVersion['branch'] = 'main'

export type DocsVersion = typeof DOCS_VERSIONS[number]

/** The version unprefixed URLs redirect to and the landing page links to. */
export const DEFAULT_DOCS_VERSION: DocsVersion = DOCS_VERSIONS[0]

export function getDocsVersion(path: string): DocsVersion | undefined {
  const slug = path.split('/')[1]
  return DOCS_VERSIONS.find(version => version.slug === slug)
}

export function versionPath(version: DocsVersion, path: string): string {
  return `/${version.slug}${path === '/' ? '' : path}`
}
