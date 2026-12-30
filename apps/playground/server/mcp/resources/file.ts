import { readFile } from 'node:fs/promises'
import { defineMcpResource } from '@nuxtjs/mcp-toolkit/server'

const publicFiles = ['nuxt.config.ts', 'package.json', 'tsconfig.json']

export default defineMcpResource({
  name: 'file',
  uriTemplate: 'file:///project/{path}',
  list: () => publicFiles.map(name => ({ name, uri: `file:///project/${name}` })),
  handler: (_uri, { path }) => {
    if (!publicFiles.includes(path)) throw new Error('File is not a public project file.')
    return readFile(path, 'utf8')
  },
})
