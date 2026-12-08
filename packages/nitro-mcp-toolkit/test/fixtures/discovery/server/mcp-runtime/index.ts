import { defineMcpServer } from 'nitro-mcp-toolkit'
export default defineMcpServer({
  name: 'indexed-server',
  instructions: 'Index instructions',
  auth: { schemes: ['bearer'], validate: ({ token }) => token === 'index-token' },
  skills: (event) => [
    {
      path: `${event.req.headers.get('x-org') ?? 'public'}/policy`,
      files: {
        'SKILL.md': '---\nname: policy\ndescription: The caller organization policy.\n---\n',
      },
    },
  ],
})
