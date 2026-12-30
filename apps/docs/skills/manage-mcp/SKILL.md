---
name: manage-mcp
description: Builds, configures, and debugs MCP servers with @nuxtjs/mcp-toolkit 1.x or nitro-mcp-toolkit - tools, resources, prompts, endpoints, OAuth and scopes, events, observability, and testing. Use when adding or changing server/mcp definitions, configuring mcp in nuxt.config, migrating from 0.x, or fixing MCP client connection, auth, or discovery problems.
---

# Nuxt MCP Toolkit 1.0

Use this skill to install the module, author tools/resources/prompts, configure endpoints or troubleshoot a Nuxt MCP server. Inspect the installed version first: this skill describes the 1.0 API. For standalone Nitro use `nitro-mcp-toolkit`, whose definitions are the same.

## Gotchas

Models trained on 0.x generate removed APIs by default. Check every definition and config you write against this list.

- Do not generate Code Mode, `experimental_codeMode`, `defineMcpHandler`, raw Zod shape schemas, SDK `ResourceTemplate`/`completable`, `useMcpServer`, `getSdkServer`, the ambient session/elicitation/logger wrappers, global `listMcp*`/`getMcp*` queries, or SDK server-creation hooks. Use configured servers, shared definitions, explicit request events, application storage, and engine helpers. The migration guide is `/getting-started/migration`.
- Built-in MCP Apps are deferred. Do not generate `defineMcpApp`, `useMcpApp`, `@nuxtjs/mcp-toolkit/app`, or widget-discovery configuration. Move server-side App logic into regular tools.
- `oauth` is not a `nuxt.config.ts` option; the module refuses it. Configure OAuth in the server's `index.ts` with `defineMcpServer({ oauth })`. See [OAuth setup](references/oauth.md).
- Raw Zod shapes are not schemas: wrap them in `z.object(...)`, and omit `inputSchema` instead of passing `z.object({})`.

## Start

Install `@nuxtjs/mcp-toolkit@beta` and a Standard Schema library such as Zod. Inspect the installed version; unversioned installs select stable 0.x while `latest` remains there. Requires Nuxt 4.6 or later and a Nitro server builder.

```ts
export default defineNuxtConfig({
  modules: ['@nuxtjs/mcp-toolkit'],
  mcp: { name: 'My MCP server', version: '1.0.0' },
})
```

Create default exports under `server/mcp/{tools,resources,prompts,events}`. The endpoint is `/mcp`; names and titles come from filenames, except event types, which always set `name`. Use explicit imports from `@nuxtjs/mcp-toolkit/server` when auto-imports are disabled.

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

With input, callbacks receive `(args, event)`; without input, they receive `event`. Omit `inputSchema` for definitions without arguments and remove unused schema imports. Keep identity in request context, never in a definition shared across users. See [tools](references/tools.md).

## Results, resources, and prompts

Tool values are normalized automatically. `outputSchema` narrows and validates the return type: return schema data directly. Use `toolResult()` for a full protocol envelope alongside an output schema. `imageResult` and `audioResult` produce media blocks. Thrown H3 and evlog errors become `isError` tool results with their message; any other thrown error answers `The tool "<name>" failed on the server.` outside development. Plain object returns also carry `structuredContent`.

Resources use `uri` or `uriTemplate`, top-level `mimeType`, and a handler returning text or a contents result. Template callbacks receive `(uri, variables, event)`. `list` returns descriptors directly. See [resources](references/resources.md).

Prompts return a string for one user message, or an explicit `messages` result. A static prompt with no arguments can be `server/mcp/prompts/<name>.md` instead: optional frontmatter with only `name`, `title` and `description`, and a body served verbatim as one user message; it is inlined at build time and a broken file fails with `mcp.INVALID_PROMPT`. Use `arguments` with completion callbacks when dynamic suggestions are needed. See [prompts](references/prompts.md).

## Caching and input examples

Cache reusable application functions with Nitro `defineCachedFunction`, leaving tool input/output schemas in place. Use `nitropack/runtime` in Nuxt 4/Nitro 2 or `nitro/cache` in Nitro 3. Define the cached function outside the handler, specify `name`, set `maxAge` in seconds, and choose `swr` explicitly. Hash all data-selection arguments, including verified identity for private results; authorization must run on every invocation before calling the cached function. Follow the host version’s storage and lifecycle requirements.

The current beta has no tool-level `cache` option or typed top-level `inputExamples` helper. For schema examples, use JSON Schema annotations (Zod 4: `.meta({ examples })`). `_meta` is standard MCP extension metadata, but `_meta.inputExamples` is a custom convention that clients may ignore. Do not describe it as a required or universally supported API. See the complete [tool examples](references/tools.md).

## Endpoints and discovery

```ts [nuxt.config.ts]
export default defineNuxtConfig({
  modules: ['@nuxtjs/mcp-toolkit'],
  mcp: {
    servers: {
      default: { dir: 'mcp' },
      admin: { dir: 'mcp-admin', auth: './server/mcp-admin/auth.ts' },
    },
  },
})
```

This mounts `/mcp` and `/mcp/admin`. Each server scans only its own roots. Paths are relative to every Nuxt layer's server directory. The main app overrides the same relative file in extended layers; earlier configured directory roots take priority. Duplicate advertised names and URIs fail validation.

Use groups and tags for metadata, not authorization. Import generated endpoints from `@nuxtjs/mcp-toolkit/servers` and filter `handler.definitions` with ordinary arrays. A non-default export name follows the camel-cased route slug. On Nitro 3 release candidates (Nuxt 4.7 with Nitro v3) only `mcp` is typed there; import other servers from their handler id, such as `import mcpAdmin from '#mcp/mcp-admin/handler'`. See [servers](references/handlers.md).

Put endpoint extensions in `<dir>/extensions.ts` with `defineMcpExtensions([...])` (`plugins.ts` and `defineMcpPlugins` are the former names and still work), such as `mcpTasks()` for SEP-2663 tasks (tools answer with `mcpTask(event, { run })` after `canCreateTask(event)`; on serverless or multi-instance hosts pass `mcpTasks({ storage: useStorage('mcp-tasks') })` on a durable driver so `tasks/get` works on every instance). Extensions are experimental and may change in any release. Endpoints run on h3-mcp by default; `engine: 'sdk'` (experimental, needs `@modelcontextprotocol/server`) serves them with the official MCP SDK, which refuses h3-mcp plugins but runs toolkit extensions such as `mcpTasks()`. Don't suggest the SDK engine unless the user asks for it. An `auth` file default-exports `defineMcpAuth({ schemes: ['bearer'], validate })` options; callbacks can read private runtime configuration. Paths resolve from the project root, with Nuxt aliases supported. Keep automatic discovery for live verifiers; manual collections can still use an ordinary route exporting `createMcpHandler(...)`.

## Authorization and request context

Use endpoint `oauth` for JWT access tokens and protected-resource metadata. Provider connectors under `@nuxtjs/mcp-toolkit/oauth/*` return the same options. Custom verifiers pass `verify` in the endpoint's `oauth` options. The toolkit serves protected-resource metadata and validates access tokens; the provider owns login, client registration and token issuance. Test wrong audience/issuer, expiry, missing scopes and the real client login flow. See [OAuth setup](references/oauth.md).

Definition `scopes` check verified `event.context.oauth` claims before invocation or application enumeration/completion. To serve some definitions without sign-in on an OAuth endpoint, set `anonymous: true` and mark them `public: true`; see [OAuth setup](references/oauth.md). Static metadata remains listed. To hide tools per caller (roles, plans, feature flags), give a tool `enabled: event => boolean` or the server `toolEnabled: (tool, event) => boolean` in `index.ts`; a tool is shown only when both allow it, hidden tools answer `Tool not found`, calls to them reach `mcp:auth` with `stage: 'enabled'`, and `definitions` stays full. Sensitive catalogs belong behind their own endpoint authentication. Do not trust client role headers or argument user IDs as identity.

Native Nuxt middleware runs before MCP, and its context reaches handlers. `event.context.mcp` provides cancellation, progress, logging, and continuation data. Set `notifications: true` on the server to advertise list-changed/resource-updated support and keep `subscriptions/listen` streams open for `event.context.mcp.notifier` and `handler.notify`; the engine's `notify` function remains request-scoped. See [middleware](references/middleware.md).

For server observability, use the `mcp:request`, `mcp:operation`, and `mcp:auth` Nitro hooks, or `observers` in `defineMcpServer` and `createMcpHandler`. OpenTelemetry server spans are on by default and go to the app's tracer provider; on Vercel they reach Vercel's tracing with nothing to install (the module registers `@vercel/otel` on the `vercel` preset when the app has it), and the project needs a sampling rule under Settings > Tracing. `evlog()` ships as an observer under `@nuxtjs/mcp-toolkit/evlog` and is on automatically with `evlog/nuxt`. Don't log `operation.arguments` or the raw `event` without redaction. See [middleware and hooks](references/middleware.md).

## Client compatibility

Keep `era: 'dual'` to serve modern `2026-07-28` and 2025 Streamable HTTP clients. Do not claim every client supports every feature. Ordinary tools/resources/prompts work across both paths; input-required continuations require modern capabilities. Offer required values as ordinary arguments or clear instructions for older clients.

Use `mcpElicit`, `mcpElicitUrl`, `canRequestInput`, `inputRequired`, `getInputResponses`, `getElicitedContent`, and `getMissingInputs` from the shared engine. Validate resumed input. `defineRequestState` signs state, but does not encrypt it or make it single-use; bind authorization-sensitive state to verified identity.

`session: true` enables legacy protocol sessions. Keep durable application state in storage keyed by verified identity. See [state](references/sessions.md).

## Verify

Use the DevTools MCP Inspector launcher or `@nuxtjs/mcp-toolkit/testing`. Test both `era: 'modern'` and `era: 'legacy'`, auth rejection, request context, and server-specific discovery. Build a real Nuxt fixture for integration, layers, streaming, and disconnect checks. See [testing](references/testing.md) and [troubleshooting](references/troubleshooting.md).

## Events (experimental)

`defineMcpEvent` under `server/mcp/events/` serves the MCP Events extension (SEP-3415) with webhook and poll delivery. Read [events](references/events.md) before adding an event type, webhook storage, or a ChatGPT, eve, or AI SDK subscriber.

## Skills (experimental)

A server serves Agent Skills over MCP (SEP-2640) with no extension file. Put each skill in its own directory under `server/mcp/skills/<path>/` with a `SKILL.md` whose frontmatter has `name` (lowercase, matching the directory) and `description`; supporting files sit beside it. To serve skills kept elsewhere, such as a repository's `skills/` or `.agents/skills/`, set `mcp: { skills: ['skills', '.agents/skills'] }` (root-relative) instead of symlinking. The folder is inlined at build time and a broken skill fails the build with `mcp.INVALID_SKILL`. For skills that depend on the caller, return `[{ path, files }]` from `defineMcpServer({ skills: (event) => ... })`; files are strings or `Uint8Array`, and `SKILL.md` carries its own frontmatter. Do not compute digests, listings or `skill://` resources yourself, and do not install the SDK's `SkillsExtension`: the toolkit serves `skills/list`, `skills/get`, directory reads and file reads on both engines. Docs: `/core/skills`.
