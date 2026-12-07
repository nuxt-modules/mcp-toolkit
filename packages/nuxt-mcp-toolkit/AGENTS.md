# @nuxtjs/mcp-toolkit

Rules for the Nuxt module. They add to the root `AGENTS.md`; the shared runtime and its invariants are in `packages/nitro-mcp-toolkit/AGENTS.md`.

## Shared definitions

Both packages use the Nitro toolkit’s definitions and h3-mcp runtime. The Nuxt package re-exports the shared helpers from `@nuxtjs/mcp-toolkit/server` and adapts manually composed handlers through `nuxt/server`. It requires Nuxt 4.6 or later. Keep its Nuxt-ecosystem build and lint tooling. Every other Nitro runtime subpath has a one-line `export *` mirror under the same Nuxt name, except `oauth/accounts`, which re-exports it with a Nuxt secret default; `test/surface.test.ts` fails when the two drift, and the Nuxt package lists the optional peers those subpaths need. Server auto-imports are `Object.keys` of the core runtime plus every `Mcp*` type in its declarations (`coreTypeNames` in `src/setup/auto-imports.ts`, which follows the `export *` of a stubbed build); spec types stay explicit imports.

```ts
import { z } from 'zod'
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpTool({
  inputSchema: z.object({ id: z.string() }),
  outputSchema: z.object({ name: z.string() }),
  handler: ({ id }, event) => readForUser(id, event.context.oauth?.sub),
})
```

Schemas are complete Standard Schema objects. With input, handlers receive `(args, event)`; without input, they receive `event`. Output schemas narrow and validate the returned data. Full envelopes alongside output schemas require `toolResult()`.

For definitions without arguments, omit `inputSchema` and any unused schema-library import. Do not add an empty `z.object({})` as boilerplate.

Resources use `uri` or `uriTemplate`, top-level MIME metadata, and text or contents results. Prompt strings are user messages; explicit messages support other roles. Completion uses explicit prompt `arguments` or resource-template callbacks.

Configure Nuxt endpoints with `mcp.servers`, keyed by logical name. `default` uses the base route; other keys use `<route>/<key>` unless overridden. Each `dir` is relative to every Nuxt layer’s server directory. Earlier roots take priority, with the main app before extended layers.

Code Mode, ambient session/logger/elicitation wrappers, SDK escape hatches, global registry-query helpers, per-definition result caching, and the old provider runtime are removed. Use explicit events, application services, and engine continuation helpers. Built-in MCP Apps remain excluded from the beta.

Apps import generated servers from `@nuxtjs/mcp-toolkit/servers`, the `export *` mirror of the Nitro virtual, because the app cannot resolve `nitro-mcp-toolkit` under strict pnpm. The module types it in `types/mcp-toolkit-servers.d.ts`; keep that apart from `types/mcp-servers.d.ts`, which the Nitro module writes to the same directory for `nitro-mcp-toolkit/servers`.

The Nuxt integration builds the Nitro toolkit before generating types. Its public H3 types import `h3/generic` so Nuxt’s H3 v1 alias cannot change the MCP callback’s web request type. The composed-route adapter preserves the host context by reference and relays disconnects; do not replace it with a context copy.

Input helpers publish `h3/generic` event signatures, including signed-state codecs. The test client requires only a request-to-response fetch function, independently of host context types.

## Tests

Tests are Vitest suites in `test/`, built against the mini Nuxt apps in `test/fixtures/`, which resolve their dependencies from the root install. Copy the pattern in `test/tools.test.ts`: `setup({ rootDir })` from `@nuxt/test-utils/e2e` once per `describe`, then `setupMcpClient(url)`, `getMcpClient()` and `cleanupMcpTests()` from `test/helpers/mcp-setup.ts`.

The MCP SDK v1 (`@modelcontextprotocol/sdk`) is only the client these tests connect with; the runtime never imports it.

- `shared-engine.test.ts` covers modern/legacy wiring, layers, auth, context, subscriptions, and disconnects.
- `surface.test.ts` keeps the Nuxt subpath mirrors in step with the Nitro runtime.
- `types.test.ts` checks the public MCP request types inside the Nuxt host.

The DevTools **MCP Inspector** tab opens an inspector for the running dev server's definitions in a new browser tab.
