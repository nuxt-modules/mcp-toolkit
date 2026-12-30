import { z } from 'zod'
import { defineMcpEvent } from 'nitro-mcp-toolkit'

const deploys = [{ id: 'd1', project: 'web', status: 'ready' }]

export default defineMcpEvent({
  name: 'deploy.finished',
  inputSchema: z.object({ project: z.string() }),
  payloadSchema: z.object({ project: z.string(), status: z.string() }),
  check: ({ project }, { cursor }) =>
    cursor === null
      ? { events: [], cursor: '0' }
      : {
          events: deploys
            .slice(Number(cursor))
            .filter((deploy) => deploy.project === project)
            .map(({ id, ...data }) => ({ eventId: id, data })),
          cursor: String(deploys.length),
        },
})
