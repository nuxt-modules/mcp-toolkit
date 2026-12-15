import { wgslVitePlugin } from '@vgpu/wgsl/loader-vite'
import { DEFAULT_DOCS_VERSION, DOCS_VERSIONS, getDocsVersion, type DocsVersion } from './shared/utils/versions'

// Top-level sections of the unprefixed URLs that predate versioning, and the 0.x pages that replaced older paths.
const DOCS_SECTIONS = ['getting-started', 'tools', 'resources', 'prompts', 'handlers', 'apps', 'advanced', 'examples']

const LEGACY_PATHS: Record<string, string> = {
  '/core-concepts': '/tools/overview',
  '/core-concepts/configuration': '/getting-started/configuration',
  '/core-concepts/tools': '/tools/overview',
  '/core-concepts/resources': '/resources/overview',
  '/core-concepts/prompts': '/prompts/overview',
  '/core-concepts/handlers': '/handlers/overview',
  '/core-concepts/apps': '/apps/overview',
  '/getting-started': '/getting-started/introduction',
  '/examples': '/examples/common-patterns',
  '/advanced': '/advanced/custom-paths',
  '/tools': '/tools/overview',
  '/resources': '/resources/overview',
  '/prompts': '/prompts/overview',
  '/handlers': '/handlers/overview',
  '/apps': '/apps/overview',
}

// Section roots that have no page of their own, per version.
const SECTION_ROOTS: Record<DocsVersion['slug'], Record<string, string>> = {
  '0.x': {
    'getting-started': '/getting-started/introduction',
    'tools': '/tools/overview',
    'resources': '/resources/overview',
    'prompts': '/prompts/overview',
    'handlers': '/handlers/overview',
    'apps': '/apps/overview',
    'advanced': '/advanced/custom-paths',
    'examples': '/examples/common-patterns',
  },
  '1.x': {
    'getting-started': '/getting-started/introduction',
    'core': '/core/overview',
    'tools': '/core/tools/define-tools',
    'resources': '/core/resources/define-resources',
    'prompts': '/core/prompts/define-prompts',
    'servers': '/servers/overview',
    'handlers': '/servers/overview',
    'authentication': '/authentication/overview',
    'observability': '/observability/overview',
    'advanced': '/advanced/runtime/request-context',
    'guides': '/guides/admin-mcp-server',
    'reference': '/reference/module-options',
  },
}

// 1.x pages the 1.0 rewrite moved or merged: the 0.x paths a reader switching versions lands on,
// and the 1.x paths that moved into the Core section.
const V1_MOVED: Record<string, string> = {
  '/getting-started/configuration': '/servers/overview',
  '/getting-started/beta-migration': '/getting-started/migration',
  '/getting-started/oauth': '/authentication/oauth',
  '/tools/overview': '/core/tools/define-tools',
  '/tools/schema-handler': '/core/tools/input-schemas',
  '/tools/annotations': '/core/tools/annotations-metadata',
  '/tools/errors-caching': '/core/tools/errors',
  '/tools/groups-organization': '/servers/catalogs',
  '/resources/overview': '/core/resources/define-resources',
  '/resources/static-and-structure': '/core/resources/define-resources',
  '/resources/content-metadata-errors': '/core/resources/contents',
  '/resources/templates-and-handlers': '/core/resources/resource-templates',
  '/resources/organization': '/servers/catalogs',
  '/prompts/overview': '/core/prompts/define-prompts',
  '/prompts/authoring': '/core/prompts/define-prompts',
  '/prompts/input-handler-messages': '/core/prompts/messages',
  '/prompts/patterns-advanced': '/core/prompts/patterns',
  '/handlers/overview': '/servers/overview',
  '/handlers/default-and-custom': '/servers/overview',
  '/handlers/structure-and-options': '/servers/overview',
  '/handlers/examples-routing': '/servers/composition',
  '/handlers/sharing-practices': '/servers/composition',
  '/handlers/organization': '/servers/directories-layers',
  '/advanced/custom-paths': '/servers/directories-layers',
  '/advanced/middleware': '/advanced/runtime/request-context',
  '/advanced/hooks': '/observability/hooks-observers',
  '/advanced/logging': '/observability/evlog',
  '/advanced/evals': '/advanced/tooling/testing',
  '/advanced/sessions': '/advanced/runtime/state-sessions',
  '/advanced/dynamic-definitions': '/advanced/runtime/notifications',
  '/advanced/listing-definitions': '/servers/catalogs',
  '/examples/authentication': '/authentication/overview',
  '/examples/common-patterns': '/core/tools/define-tools',
  '/tools/define-tools': '/core/tools/define-tools',
  '/tools/results-errors': '/core/tools/results',
  '/tools/annotations-metadata': '/core/tools/annotations-metadata',
  '/resources/define-resources': '/core/resources/define-resources',
  '/resources/resource-templates': '/core/resources/resource-templates',
  '/prompts/define-prompts': '/core/prompts/define-prompts',
  '/advanced/elicitation': '/core/tools/elicitation',
  '/advanced/notifications-progress': '/advanced/runtime/notifications',
  '/advanced/observability': '/observability/overview',
  '/advanced/feedback': '/observability/feedback',
  '/advanced/request-context': '/advanced/runtime/request-context',
  '/advanced/notifications': '/advanced/runtime/notifications',
  '/advanced/state-sessions': '/advanced/runtime/state-sessions',
  '/advanced/caching': '/advanced/runtime/caching',
  '/advanced/protocol-runtimes': '/advanced/protocol/runtimes',
  '/advanced/engines': '/advanced/protocol/engines',
  '/advanced/extension-plugins': '/advanced/protocol/extension-plugins',
  '/advanced/testing': '/advanced/tooling/testing',
  '/advanced/typescript': '/advanced/tooling/typescript',
  '/advanced/llms-txt': '/advanced/tooling/llms-txt',
  '/advanced/security': '/authentication/hardening',
}

const LINK_PROPS = ['href', 'to', 'linkTo']

function prefixLink(link: string, slug: string): string {
  if (!link.startsWith('/') || link.startsWith('//') || getDocsVersion(link)) return link
  return `/${slug}${link}`
}

// Search engines cut titles past about 60 characters and descriptions outside about 140 to 160.
function checkSeoFields(path: string, page: Record<string, unknown>): void {
  const seo = (page.seo ?? {}) as Record<string, unknown>
  for (const [field, value, min, max] of [
    ['title', seo.title ?? page.title, 1, 60],
    ['description', seo.description ?? page.description, 140, 160],
  ] as const) {
    if (typeof value !== 'string') {
      throw new TypeError(`${path}: ${field} must be a string; quote front matter values that contain ": "`)
    }
    if (value.length < min || value.length > max) {
      console.warn(`[docs] ${path}: ${field} is ${value.length} characters, aim for ${min}-${max}`)
    }
  }
}

// Walks minimark nodes (`[tag, props, ...children]`) and the objects inside props, such as a `links` array.
function prefixLinks(value: unknown, slug: string): void {
  if (Array.isArray(value)) {
    value.forEach(child => prefixLinks(child, slug))
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    if (LINK_PROPS.includes(key) && typeof child === 'string') {
      Reflect.set(value, key, prefixLink(child, slug))
    }
    // MDC stores array and object props as JSON in a `:`-bound prop.
    else if (key.startsWith(':') && typeof child === 'string' && /^[[{]/.test(child)) {
      const parsed: unknown = JSON.parse(child)
      prefixLinks(parsed, slug)
      Reflect.set(value, key, JSON.stringify(parsed))
    }
    else {
      prefixLinks(child, slug)
    }
  }
}

export default defineNuxtConfig({
  extends: ['docus'],

  modules: [
    '@nuxtjs/mcp-toolkit',
    'motion-v/nuxt',
    '@vercel/analytics',
    '@vercel/speed-insights',
  ],

  css: ['~/assets/css/main.css'],

  site: {
    name: 'Nuxt MCP Toolkit',
  },

  mdc: {
    highlight: {
      noApiRoute: false,
    },
  },

  routeRules: {
    // Every version lives under its own prefix; the unprefixed URLs, including the legacy
    // "core-concepts" pages and their raw markdown, go to the default version.
    ...Object.fromEntries(DOCS_SECTIONS.flatMap(section => [
      [`/${section}/**`, { redirect: { to: `/${DEFAULT_DOCS_VERSION.slug}/${section}/**`, statusCode: 301 } }],
      [`/raw/${section}/**`, { redirect: { to: `/raw/${DEFAULT_DOCS_VERSION.slug}/${section}/**`, statusCode: 301 } }],
    ])),
    // Sections only 1.x has, for absolute links written before the version prefix existed.
    ...Object.fromEntries(['servers', 'authentication', 'reference'].flatMap(section => [
      [`/${section}/**`, { redirect: { to: `/1.x/${section}/**`, statusCode: 301 } }],
      [`/raw/${section}/**`, { redirect: { to: `/raw/1.x/${section}/**`, statusCode: 301 } }],
    ])),
    ...Object.fromEntries(Object.entries(LEGACY_PATHS).flatMap(([from, to]) => [
      [from, { redirect: { to: `/0.x${to}`, statusCode: 301 } }],
      [`/raw${from}.md`, { redirect: { to: `/raw/0.x${to}.md`, statusCode: 301 } }],
    ])),
    ...Object.fromEntries(Object.entries(V1_MOVED).flatMap(([from, to]) => [
      [`/1.x${from}`, { redirect: { to: `/1.x${to}`, statusCode: 301 } }],
      [`/raw/1.x${from}.md`, { redirect: { to: `/raw/1.x${to}.md`, statusCode: 301 } }],
    ])),
    ...Object.fromEntries(DOCS_VERSIONS.flatMap(version => Object.entries(SECTION_ROOTS[version.slug]).map(([section, page]) =>
      [`/${version.slug}/${section}`, { redirect: `/${version.slug}${page}` }]))),
    ...Object.fromEntries(DOCS_VERSIONS.flatMap(version => [
      [`/${version.slug}`, { redirect: `/${version.slug}/getting-started/introduction` }],
      // A prerelease stays reachable but out of search engines and the sitemap.
      ...(version.prerelease
        ? [[`/${version.slug}/**`, { robots: 'noindex, follow' }], [`/raw/${version.slug}/**`, { robots: 'noindex, follow' }]]
        : []),
    ])),
  },

  experimental: {
    asyncContext: true,
  },

  nitro: {
    prerender: {
      routes: DOCS_VERSIONS.flatMap(version => [`/${version.slug}/llms-full.txt`, `/${version.slug}/.well-known/skills/index.json`]),
    },
    externals: {
      // Vercel serverless bundles externalize unhead but fail to trace dist/server.mjs.
      inline: ['minimark', 'unhead', '@unhead/vue', '@unhead/dom', '@unhead/schema'],
    },
  },

  serverHandlers: DOCS_VERSIONS.flatMap(version => [
    { route: `/${version.slug}/llms-full.txt`, handler: '~~/server/handlers/versioned-llms-full.ts' },
    { route: `/${version.slug}/.well-known/skills/**`, handler: '~~/server/handlers/versioned-skills.ts' },
  ]),

  vite: {
    plugins: [wgslVitePlugin()],
  },

  hooks: {
    // Pages link to each other without a version (`/tools/overview`); point those links at the page's
    // own version, and the landing page's at the default one.
    'content:file:afterParse'({ content }) {
      const path = String(content.path ?? '')
      const version = path === '/' ? DEFAULT_DOCS_VERSION : getDocsVersion(path)
      if (!version) return
      if (!path.endsWith('/.navigation')) checkSeoFields(path, content)
      prefixLinks(content.body, version.slug)
      prefixLinks(content.links, version.slug)
    },
  },

  // Skill files end in `.md`; keep them out of the markdown-twin negotiation so the skills handler serves them.
  agentDiscovery: {
    discovery: {
      mcpServerCard: false,
      links: [
        { href: '/mcp/server-card', rel: 'service-desc', type: 'application/mcp-server-card+json', anchor: '/mcp', title: 'MCP server card' },
        { href: '/mcp', rel: 'service', title: 'MCP endpoint', header: false },
      ],
    },
    excludePrefixes: { extend: DOCS_VERSIONS.map(version => `/${version.slug}/.well-known/`) },
  },

  icon: {
    customCollections: [
      {
        prefix: 'custom',
        dir: './app/assets/icons',
      },
    ],
    clientBundle: {
      scan: true,
      includeCustomCollections: true,
    },
    provider: 'iconify',
  },

  llms: {
    domain: 'https://mcp-toolkit.nuxt.dev',
    // Stable first, so an agent reading top-down reaches the API most projects run.
    sections: DOCS_VERSIONS.toSorted((a, b) => Number(a.prerelease) - Number(b.prerelease)).map(version => ({
      title: `${version.label}${version.prerelease ? ' (beta)' : ''}`,
      description: `Documentation for \`@nuxtjs/mcp-toolkit@${version.distTag}\`.${version.prerelease ? ` Its APIs may still change during the beta. The stable release is documented in ${DEFAULT_DOCS_VERSION.label}.` : ''}`,
      contentCollection: version.collection,
    })),
    title: 'Nuxt MCP Toolkit',
    description: 'Create MCP servers directly in your Nuxt application. Define tools, resources, and prompts with a simple and intuitive API.',
    full: {
      title: 'Nuxt MCP Toolkit',
      description: 'Create MCP servers directly in your Nuxt application. Define tools, resources, and prompts with a simple and intuitive API.',
    },
  },

  mcp: {
    name: 'Nuxt MCP Toolkit',
    description: 'Search and read the Nuxt MCP Toolkit documentation.',
    // A browser opening /mcp lands on the docs instead of a 406.
    browserRedirect: '/',
    discovery: true,
    install: true,
  },
})
