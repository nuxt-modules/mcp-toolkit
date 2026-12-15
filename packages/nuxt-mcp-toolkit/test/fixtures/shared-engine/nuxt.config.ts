import Mcp from '../../../src/module'

export default defineNuxtConfig({
  extends: ['./layer'],
  modules: [[Mcp, {
    name: 'shared-engine-fixture',
    browserRedirect: '/docs/mcp',
    install: true,
    discovery: true,
    servers: {
      default: { route: '/mcp', notifications: true },
      admin: { route: '/admin/mcp', dir: 'mcp-admin', discovery: false, install: true },
      runtime: { route: '/runtime/mcp', dir: 'mcp-runtime' },
    },
  }]],
  runtimeConfig: { mcpAdminToken: 'demo-token', mcpRuntimeToken: 'member-token' },
})
