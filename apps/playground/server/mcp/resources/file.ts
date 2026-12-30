import { readFile } from 'node:fs/promises'
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { Variables } from '@modelcontextprotocol/sdk/shared/uriTemplate.js'

const publicFiles = ['nuxt.config.ts', 'package.json', 'tsconfig.json']

export default defineMcpResource({
  name: 'file',
  title: 'File Resource',
  uri: new ResourceTemplate('file:///project/{path}', {
    list: async () => ({
      resources: publicFiles.map(name => ({ uri: `file:///project/${name}`, name })),
    }),
  }),
  handler: async (uri: URL, variables: Variables) => {
    const path = variables.path as string
    if (!publicFiles.includes(path)) throw new Error('File is not a public project file.')

    return {
      contents: [{
        uri: uri.toString(),
        mimeType: path.endsWith('.json') ? 'application/json' : 'text/typescript',
        text: await readFile(path, 'utf-8'),
      }],
    }
  },
})
