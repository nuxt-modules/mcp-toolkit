export default defineAppConfig({
  navigation: {
    sub: 'header',
  },
  socials: {
    github: 'https://github.com/nuxt-modules/mcp-toolkit',
  },
  github: {
    url: 'https://github.com/nuxt-modules/mcp-toolkit',
    branch: 'main',
    rootDir: 'apps/nitro-docs',
  },
  ui: {
    colors: {
      primary: 'pink',
    },
    button: {
      slots: {
        base: 'active:translate-y-px transition-transform duration-300',
      },
    },
  },
})
