# Tool examples — 1.0 beta

These examples use the current shared runtime. Keep full input/output schemas when data benefits from them, and omit `inputSchema` for tools with no arguments. Names and titles come from filenames unless explicitly set.

Contents:

- Typed BMI calculator
- Tool with no arguments
- Cached external data with typed output
- Schema examples
- Results and errors
- Agent feedback

## Typed BMI calculator

```ts [server/mcp/tools/bmi-calculator.ts]
import { z } from 'zod'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

const bmiOutput = z.object({
  bmi: z.number(),
  category: z.enum(['underweight', 'normal', 'overweight', 'obese']),
})

export default defineMcpTool({
  description: 'Calculate Body Mass Index from height and weight',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: z.object({
    heightM: z.number().positive().describe('Height in meters'),
    weightKg: z.number().positive().describe('Weight in kilograms'),
  }),
  outputSchema: bmiOutput,
  handler: ({ heightM, weightKg }) => {
    const bmi = Number((weightKg / (heightM * heightM)).toFixed(2))
    const category = bmi < 18.5 ? 'underweight'
      : bmi < 25 ? 'normal'
        : bmi < 30 ? 'overweight' : 'obese'

    return { bmi, category }
  },
})
```

`outputSchema` infers the callback's return shape and validates the result. Return its data directly: the toolkit emits the value the schema parsed, defaults and transforms applied, as `structuredContent` and a compact JSON text fallback. A return value that violates the advertised output schema is a protocol error. A non-object schema, such as `z.array(item)`, reaches 2025-era clients wrapped as `{ result }`; use an object schema when every client should see the same shape.

## Tool with no arguments

```ts [server/mcp/tools/ping.ts]
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpTool({
  description: 'Check connectivity',
  handler: () => 'pong',
})
```

Do not add an empty schema or an unused Zod import. A no-input handler receives `event` as its first argument if it needs request context. With an input schema, the signature is `(args, event)`.

## Cached external data with typed output

For Nuxt 4 / Nitro 2 on Node:

```ts [server/mcp/tools/get-product.ts]
import { defineCachedFunction } from 'nitropack/runtime'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'
import { z } from 'zod'

const productSchema = z.object({
  id: z.string(),
  name: z.string(),
})

const getProduct = defineCachedFunction(async (id: string) => {
  const response = await fetch(
    `https://api.example.com/products/${encodeURIComponent(id)}`,
  )
  if (!response.ok) throw new Error('The product service is unavailable.')
  return productSchema.parse(await response.json())
}, {
  name: 'mcp-public-product',
  maxAge: 600,
  swr: false,
})

export default defineMcpTool({
  description: 'Get a public product',
  annotations: { readOnlyHint: true, openWorldHint: true },
  inputSchema: z.object({ id: z.string().min(1) }),
  outputSchema: productSchema,
  handler: ({ id }) => getProduct(id),
})
```

Replace the example upstream URL. The default key hashes function arguments, so each product ID gets its own entry. `maxAge` is seconds; `swr: false` waits for fresh data after expiry. Parse upstream data before caching it. For standalone Nitro 3, import `defineCachedFunction` from `nitro/cache` and tool helpers from `nitro-mcp-toolkit`.

Cache application values rather than JSON-RPC responses. Authorize private operations on every invocation and include verified user/tenant identity in the cached function arguments. Do not capture identity in a shared closure or put the only access check inside a cached function.

The beta does not accept the old tool-level `cache: '10m'` option. See [errors and caching](https://mcp-toolkit.nuxt.dev/1.x/advanced/runtime/caching) for storage, lifecycle, and client-cache distinctions. Worker lifecycle support must use the host's event/runtime; a toolkit MCP event inside Nitro 2 is not its native H3 v1 cache event.

## Schema examples

```ts [server/mcp/tools/preview-search.ts]
import { z } from 'zod'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

const input = z.object({
  query: z.string(),
  limit: z.number().int().positive().default(10),
})
const examples = [{ query: 'caching' }]

export default defineMcpTool({
  description: 'Preview search parameters',
  inputSchema: input.meta({ examples }),
  handler: args => args,
})
```

Zod's `.meta({ examples })` emits the JSON Schema `examples` annotation. Client use of examples varies.

MCP `_meta` is a separate extension-metadata field. `_meta.inputExamples` is a custom convention, not a standard MCP input-example field. The 0.x top-level `inputExamples` helper is not in the current beta; do not generate it as though it exists. Use the custom metadata convention only for a client that expects it. See [annotations and metadata](https://mcp-toolkit.nuxt.dev/1.x/core/tools/annotations-metadata).

## Results and errors

Without an output schema, a plain object return is sent as `structuredContent` plus compact JSON text; arrays stay text only. Use `toolResult({ content, structuredContent })` for a full protocol envelope alongside an output schema. Without it, objects with fields named `content` or `isError` still mean schema data when an output schema exists. `imageResult` and `audioResult` create media blocks.

Thrown H3 and evlog errors become `isError` results with their message, status and data, at any status. Any other thrown error is logged and answers the `mcp.TOOL_FAILED` evlog error (`The tool "<name>" failed on the server.`), except with `NODE_ENV=development`, where its message is sent. Throw evlog's `createError` (with `why` and `fix`) for anything the model should read. Arguments that fail input validation produce an `isError` result without invoking the handler. Unknown tools and invalid advertised output produce protocol errors. Keep private diagnostics in application logging.

Annotations describe behavior but never grant authorization. Use typed `group`, `tags`, and `scopes` properties; do not hand-build their generated `_meta` entries. For private catalog metadata, use independently authenticated endpoints.

## Agent feedback

```ts [nuxt.config.ts]
mcp: { feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } } }
```

`feedback: true` adds a `send-feedback` tool to every server, appends a hint pointing at it to other tools' unexpected errors, logs each report and calls the `mcp:feedback` Nitro hook with `(report, event)`. Built-in destinations: `webhook` (JSON POST; URL and headers as strings or `{ env: 'NAME' }`, read at request time; the OAuth user and session are left out) and, in code, `send: sentry(Sentry)` from `@nuxtjs/mcp-toolkit/feedback`, which takes the app's own Sentry SDK (Sentry keys its client by SDK version) and calls `captureFeedback` with `mcp.*` tags. The toolkit does not group, deduplicate or open issues: do that in the hook or a downstream tool. For one server or `createMcpHandler`, pass `feedback: true` (or `feedback: false` to override a module default), or pass `feedback()` from `@nuxtjs/mcp-toolkit/feedback` for options and `send` functions. Agents fill `kind` and `summary` (required), `toolName` (`tool_name` also accepted), `impact`, `details`, `suggestion`, `task`; the tool answers `structuredContent` `{ message }` under an `outputSchema`, and is annotated `idempotentHint: false`; the toolkit adds id, time, server, client, OAuth subject, session, trace ID and `tool.exists`. Free text is scrubbed of tokens, credential values, emails, phone numbers, IP addresses, card numbers and US SSNs; a loop guard accepts 60 reports per minute per instance (`limit`). See [agent feedback](https://mcp-toolkit.nuxt.dev/1.x/observability/feedback).
