import { defineNuxtConfig } from 'nuxt/config'

export default defineNuxtConfig({
  extends: ['../llms'],
  nitro: { preset: 'static', prerender: { routes: ['/llms.txt'] } },
})
