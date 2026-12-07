---
"nitro-mcp-toolkit": minor
"@nuxtjs/mcp-toolkit": minor
---

MCP Events webhook delivery now knows who each delivery is for, and subscriptions can live in the application's own table.

`match` receives the subscriber as a third argument, `{ id, principal, name, arguments }`, and a new `payload(occurrence, subscriber)` returns the `data` that subscriber receives, or `null` to skip the delivery. It runs for every delivery, including a replay, so access is checked again as the subscriber instead of only at subscribe time. Its result is checked against `payloadSchema`; a skipped delivery reaches observers with `outcome: 'skipped'`.

```ts
export default defineMcpEvent({
  name: 'ticket.updated',
  inputSchema: z.object({ queue: z.string() }),
  payloadSchema: z.object({ id: z.string(), title: z.string(), assignee: z.string().optional() }),
  match: ({ queue }, occurrence) => occurrence.data.queue === queue,
  payload: async (occurrence, { principal }) =>
    (await canRead(principal, occurrence.data.id)) ? occurrence.data : null,
})
```

`eventsOptions.webhook.subscriptions` takes a store with `get`, `list`, `save`, `update` and `remove`, so subscriptions become rows of the application's own table. `save` receives the subscribing request, to fill the application's own columns. `storage` then holds only pending retries and verified callback URLs. Without `subscriptions`, nothing changes: subscriptions stay in `storage` under the same keys.

Pending retries now reference their subscription by id, so deliveries already waiting for a retry when you upgrade are dropped.
