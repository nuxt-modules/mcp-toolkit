import { wgslVitePlugin } from '@vgpu/wgsl/loader-vite'

export default defineNuxtConfig({
  extends: ['docus'],

  modules: [
    'motion-v/nuxt',
  ],

  css: ['~/assets/css/main.css'],

  site: {
    name: 'Nitro MCP Toolkit',
  },

  nitro: {
    externals: {
      // Serverless bundles externalize these but fail to trace their dist files.
      inline: ['minimark', 'unhead', '@unhead/vue', '@unhead/dom', '@unhead/schema'],
    },
  },

  vite: {
    plugins: [wgslVitePlugin()],
  },

  llms: {
    domain: 'https://nitro-mcp-toolkit.nuxt.dev',
    title: 'Nitro MCP Toolkit',
    description: 'Build a Model Context Protocol server inside any Nitro v3 app. Drop a file under server/mcp and it is served.',
  },
})
