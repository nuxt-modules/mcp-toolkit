import { addServerTemplate, defineNuxtModule } from '@nuxt/kit'
import MyModule from '../../../src/module'

const runtime = new URL('../../../src/runtime/server/index.ts', import.meta.url).pathname

export default defineNuxtConfig({
  modules: [
    MyModule,
    // A module that generates a definition, as a layer or integration would.
    defineNuxtModule({
      setup: () => void addServerTemplate({
        filename: '#generated/virtual-resource.ts',
        getContents: () => `import { defineMcpResource } from ${JSON.stringify(runtime)}
export default defineMcpResource({ uri: 'generated://virtual', handler: () => 'from a virtual module' })`,
      }),
    }),
  ],
  mcp: {
    include: {
      tools: ['~~/server/generated/aliased-tool.ts'],
      prompts: ['./server/generated/relative-prompt.ts'],
      resources: ['#generated/virtual-resource.ts'],
    },
  },
})
