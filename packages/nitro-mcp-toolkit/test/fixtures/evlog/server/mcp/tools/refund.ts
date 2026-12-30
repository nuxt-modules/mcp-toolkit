import { createError, useLogger } from 'evlog'
import { defineMcpTool } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpTool({
  inputSchema: z.object({ orderId: z.string() }),
  handler: ({ orderId }, event) => {
    useLogger(event).set({ order: { id: orderId } })
    throw createError({
      message: 'Refund window closed',
      status: 409,
      why: 'Order older than 30 days',
    })
  },
})
