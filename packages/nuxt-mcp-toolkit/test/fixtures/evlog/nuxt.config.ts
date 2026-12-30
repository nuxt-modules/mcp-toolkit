import { defineNuxtConfig } from 'nuxt/config'
import MyModule from '../../../src/module'

// No `mcp.evlog` option: installing evlog's module is what turns the integration on.
export default defineNuxtConfig({
  modules: [MyModule, 'evlog/nuxt'],
})
