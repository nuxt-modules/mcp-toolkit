# Testing — 1.0

## Test the protocol contract first

The shared testing helpers live in `@nuxtjs/mcp-toolkit/testing`. `createMcpTestClient` connects a real MCP SDK client to a handler in memory; `textOf` extracts text and `structuredOf<T>` reads typed `structuredContent`:

```ts [test/mcp.test.ts]
import { expect, it } from 'vitest'
import { z } from 'zod'
import { createMcpHandler, defineMcpTool } from '@nuxtjs/mcp-toolkit/server'
import { createMcpTestClient, structuredOf } from '@nuxtjs/mcp-toolkit/testing'

const handler = createMcpHandler({
  tools: [defineMcpTool({
    name: 'greet',
    inputSchema: z.object({ name: z.string() }),
    outputSchema: z.object({ greeting: z.string() }),
    handler: ({ name }) => ({ greeting: `Hello ${name}!` }),
  })],
})

const eras: ('modern' | 'legacy')[] = ['modern', 'legacy']
for (const era of eras) {
  it(`returns typed output for ${era} clients`, async () => {
    await using client = await createMcpTestClient(handler, { era })
    const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })
    expect(structuredOf<{ greeting: string }>(result)).toEqual({ greeting: 'Hello Ada!' })
  })
}
```

Install `vitest` and `@modelcontextprotocol/client@^2` as dev dependencies when using `createMcpTestClient`. Run the tests with `pnpm exec vitest run`.

The helper closes the connection with `await using`. Its options include `era`, `headers`, `url`, and client capabilities. Set `era: 'legacy'` as well as modern mode when compatibility matters; one negotiated version does not prove the other.

For unit tests of one `defineMcpTool` definition, `invokeMcpTool(tool, args?, { era?, headers?, url?, context? })` runs it through the real MCP pipeline in memory without wiring a handler or installing `@modelcontextprotocol/client`.

For MCP Events, use `listMcpEvents`, `pollMcpEvent`, `streamMcpEvent`, `subscribeMcpEvent`, `unsubscribeMcpEvent`, `verifyMcpWebhookSignature`, and `createMockWebhookReceiver` (or `client.listEvents()`, `client.pollEvent()`, `client.streamEvent()`, `client.subscribeEvent()`, and `client.unsubscribeEvent()` on `createMcpTestClient`). Pass `{ era: 'legacy' }` to test `2025-*` Streamable HTTP clients. `auditMcpHandler` also audits `events/list` for missing descriptions, undocumented parameters, empty delivery modes, and non-strict filter schemas (`loose-event-input-schema`).

## Audit catalog hygiene

`auditMcpHandler(handler, options?)` inspects the advertised catalog in memory without `@modelcontextprotocol/client`. It reports `tools/list` UTF-8 bytes and estimated tokens, checks descriptions (`maxDescriptionLength`, default `300`), behavioral `annotations`, parameter descriptions, root `type: "object"` and unreferenced `$defs`/`definitions`, validates prompt tool references (using optional `promptArguments`), and optionally executes `inputSchema.examples` and `_meta.inputExamples` (`executeExamples: 'read-only' | true`):

```ts [test/audit.test.ts]
import { expect, it } from 'vitest'
import { auditMcpHandler } from '@nuxtjs/mcp-toolkit/testing'

it('keeps the catalog lean and well-documented', async () => {
  const report = await auditMcpHandler(handler, {
    maxCatalogTokens: 4000,
    executeExamples: 'read-only',
    strict: true,
  })
  expect(report.issues).toEqual([])
  expect(report.ok).toBe(true)
})
```

## Test the Nuxt integration

Build a real Nuxt consumer for discovery, layers, middleware, generated imports, endpoint ownership, OAuth metadata, streaming, and disconnect behavior. An in-memory test of `fetch` does not exercise the native host route adapter.

Use real HTTP requests to verify unauthenticated rejection, valid access, wrong audience/issuer, expired tokens, missing scopes, and concurrent user isolation. Provider login and client refresh also need tests with your actual authorization server and intended MCP clients.

For modern input-required flows, test capability checks, accepted and declined input, resumed validation, state tampering/expiry, and reauthorization. Keep ordinary arguments available for older clients.

## Evaluate model tool selection

Model evals answer a different question: does a chosen model understand the advertised tools and select the right operation? Run them after deterministic protocol tests pass.

Use `toAiSdkTools(handler, { era?, headers?, url? })` to bridge an in-memory handler directly into Vercel AI SDK's `generateText` and Evalite without starting a dev server or installing `@ai-sdk/mcp`:

```ts [test/mcp.eval.ts]
import { generateText, stepCountIs } from 'ai'
import { evalite } from 'evalite'
import { toolCallAccuracy } from 'evalite/scorers'
import { toAiSdkTools } from '@nuxtjs/mcp-toolkit/testing'
import { handler } from './setup'

const model = process.env.EVAL_MODEL
if (!model) throw new Error('Set EVAL_MODEL to a model available through your configured provider.')

evalite('Greeting tool selection', {
  data: async () => [{
    input: 'Use the greeting tool to greet Ada.',
    expected: [{ toolName: 'greet', input: { name: 'Ada' } }],
  }],
  task: async (input) => {
    const tools = await toAiSdkTools(handler)
    const result = await generateText({
      model,
      prompt: input,
      tools,
      stopWhen: stepCountIs(3),
    })
    return result.steps.flatMap(step => step.toolCalls)
  },
  scorers: [({ output, expected }) => toolCallAccuracy({ actualCalls: output, expectedCalls: expected })],
})
```

Install `evalite`, `vitest`, and `ai`. Run with `pnpm exec evalite` or `pnpm exec evalite watch`. When evaluating a live remote HTTP server instead, use `createMCPClient` from `@ai-sdk/mcp` and close it in a `finally` block. Never run destructive production tools as an eval fixture.

Multi-step results inspect all steps rather than only the final response. Pin dependencies in your eval project and consult the [AI SDK MCP guide](https://ai-sdk.dev/docs/ai-sdk-core/mcp-tools) when upgrading.

Record model/provider, client revision, fixture inputs, expected calls, and failure examples. Evals complement contract tests; they do not establish protocol conformance or compatibility with every host.
