import { fileURLToPath } from 'node:url'
import { defineCollection, defineContentConfig, z } from '@nuxt/content'
import { DOCS_VERSIONS, LOCAL_DOCS_BRANCH, type DocsVersion } from './shared/utils/versions'

const REPOSITORY = 'https://github.com/nuxt-modules/mcp-toolkit'
const CONTENT_DIR = 'apps/docs/content'
const SKILLS_DIR = 'apps/docs/skills'

function localContentDir(version: DocsVersion) {
  return process.env[`DOCS_CONTENT_${version.slug.replace('.', '').toUpperCase()}`]
}

// Each version reads its pages from its own branch: this checkout's branch (`LOCAL_DOCS_BRANCH`) is
// read locally, the others are cloned at build time. `DOCS_CONTENT_1X=/path/to/v1/apps/docs/content`
// points a version at a local checkout instead, to preview its pages without pushing them.
function versionSource(version: DocsVersion) {
  const prefix = `/${version.slug}`
  const localDir = localContentDir(version)
  if (localDir) {
    return { cwd: localDir, include: '**', exclude: ['index.md'], prefix }
  }
  if (version.branch === LOCAL_DOCS_BRANCH) {
    return { include: '**', exclude: ['index.md'], prefix }
  }
  return {
    repository: { url: REPOSITORY, branch: version.branch },
    include: `${CONTENT_DIR}/**`,
    exclude: [`${CONTENT_DIR}/index.md`],
    prefix,
  }
}

// The agent skills of each version, kept as raw files and served under `/<version>/.well-known/skills/`.
function skillsSource(version: DocsVersion) {
  const localDir = localContentDir(version)
  if (localDir) {
    return { cwd: `${localDir}/../skills`, include: '**/*.md', prefix: '/' }
  }
  if (version.branch === LOCAL_DOCS_BRANCH) {
    return { cwd: fileURLToPath(new URL('skills', import.meta.url)), include: '**/*.md', prefix: '/' }
  }
  return {
    repository: { url: REPOSITORY, branch: version.branch },
    include: `${SKILLS_DIR}/**/*.md`,
    prefix: '/',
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
  collections: Object.fromEntries(DOCS_VERSIONS.flatMap(version => [
    [version.collection, defineCollection({ type: 'page', source: versionSource(version), schema })],
    [version.skillsCollection, defineCollection({
      type: 'data',
      source: skillsSource(version),
      schema: z.object({ rawbody: z.string(), name: z.string().optional(), description: z.string().optional() }),
    })],
  ])),
})
