import { defineCollection, defineContentConfig, z } from '@nuxt/content'
import { DOCS_VERSIONS, type DocsVersion } from './shared/utils/versions'

const REPOSITORY = 'https://github.com/nuxt-modules/mcp-toolkit'
const CONTENT_DIR = 'apps/docs/content'

// Each version reads its pages from its own branch: the branch this site deploys from is read
// locally, the others are cloned at build time. `DOCS_CONTENT_1X=/path/to/v1/apps/docs/content`
// points a version at a local checkout instead, to preview its pages without pushing them.
function versionSource(version: DocsVersion) {
  const prefix = `/${version.slug}`
  const localDir = process.env[`DOCS_CONTENT_${version.slug.replace('.', '').toUpperCase()}`]
  if (localDir) {
    return { cwd: localDir, include: '**', exclude: ['index.md'], prefix }
  }
  if (version.collection === 'docs') {
    return { include: '**', exclude: ['index.md'], prefix }
  }
  return {
    repository: { url: REPOSITORY, branch: version.branch },
    include: `${CONTENT_DIR}/**`,
    exclude: [`${CONTENT_DIR}/index.md`],
    prefix,
  }
}

const schema = z.object({
  links: z.array(z.object({
    label: z.string(),
    icon: z.string(),
    to: z.string(),
    target: z.string().optional(),
  })).optional(),
})

export default defineContentConfig({
  collections: Object.fromEntries(DOCS_VERSIONS.map(version => [
    version.collection,
    defineCollection({ type: 'page', source: versionSource(version), schema }),
  ])),
})
