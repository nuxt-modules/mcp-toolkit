import type { NuxtConfig } from 'nuxt/schema'
import type { ModuleOptions as LlmsOptions } from 'nuxt-llms'
import { defineNuxtConfig } from 'nuxt/config'
import MyModule from '../../../src/module'

type FixtureConfig = NuxtConfig & {
  llms: Partial<LlmsOptions> & Pick<LlmsOptions, 'domain'>
}

const config: FixtureConfig = {
  modules: [MyModule, 'nuxt-llms'],
  mcp: {
    install: true,
    servers: {
      default: {},
      admin: { discovery: false },
      internal: { discovery: false, llms: true, install: true },
    },
  },
  llms: {
    domain: 'https://fixture.test',
    title: 'Fixture',
    description: 'Fixture site.',
    sections: [
      {
        title: 'Docs',
        links: [{ title: 'Home', href: 'https://fixture.test/' }],
      },
    ],
  },
}

export default defineNuxtConfig(config)
