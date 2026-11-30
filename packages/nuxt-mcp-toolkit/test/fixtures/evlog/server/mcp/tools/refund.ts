import { useLogger } from 'evlog'
import { z } from 'zod'
import { defineMcpTool } from '../../../../../../src/runtime/server/index'

export default defineMcpTool({
  inputSchema: z.object({ orderId: z.string() }),
  handler: ({ orderId }, event) => {
    useLogger(event).set({ order: { id: orderId } })
    return 'refunded'
  },
})
