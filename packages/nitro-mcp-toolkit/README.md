# Nitro MCP Toolkit

Build a [Model Context Protocol](https://modelcontextprotocol.io) server inside a [Nitro](https://nitro.build) 2 or 3 app.

[h3-mcp](https://mcp.h3.dev) owns the protocol by default, and the official MCP SDK can take its place (see [Engines](#engines)). This package is discovery and DX on top: drop a file under `server/mcp/{tools,resources,prompts}` and it is served.

Targets protocol revision **2026-07-28** and falls back to the 2025 revisions automatically, so one endpoint serves both generations of clients.

> [!NOTE]
> Early development, built wave by wave. Everything documented here is tested, but the API can still move between releases.

## Install

```bash
npm install nitro-mcp-toolkit zod
```

H3 v2 is an internal dependency. `nitro` and `nitropack` are optional peers for their module entrypoints; `createMcpHandler` runs without either framework.

Any [Standard Schema](https://standardschema.dev) library works — Zod, Valibot, ArkType. Nothing is auto-imported: every helper is imported explicitly.

## Quick start

Add the module, then write definitions. There is nothing else to wire.

```ts
// nitro.config.ts
import { defineConfig } from 'nitro'
import mcp from 'nitro-mcp-toolkit/module'

export default defineConfig({
  modules: [mcp({ name: 'my-server', version: '1.0.0' })],
})
```

```ts
// server/mcp/tools/greet.ts
import { defineMcpTool } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpTool({
  description: 'Greet someone by name',
  inputSchema: z.object({ name: z.string() }),
  handler: ({ name }) => `Hello ${name}!`,
})
```

Your server answers MCP at `/mcp`, with one tool named `greet` — after the file it lives in.

MCP needs a server. On a static preset, `mcp()` warns and mounts no MCP routes; `nitro-mcp-toolkit/servers` still resolves, so imports of it keep building.

## Configure a server beside its definitions

An optional `index.ts` at each discovered root default-exports `defineMcpServer()`:

```ts
// server/mcp/index.ts
import { defineMcpServer } from 'nitro-mcp-toolkit'

export default defineMcpServer({
  name: 'my-server',
  instructions: 'Use the tools to explore this application.',
})
```

The file can set server metadata, instructions, protocol settings, origins, and runtime `auth` callbacks. It is imported into the server; it is never evaluated or serialized by the build. Module options still select routes and directories, and supply defaults that the index overrides. Tools, resources and prompts remain file-discovered.

The first root containing an index wins across layers. Multiple `index.ts`/`index.js`/`index.mts`/`index.mjs` files in that root are an error. An index with `auth` cannot also use module `auth` or `oauth`; conflicting or invalid exports refuse requests. Keep OAuth metadata configuration in the module options. Adding or removing an index triggers a dev rebuild; edits follow the normal module graph.

## Nitro 2

Nitro 2 applications use the adapter entrypoint:

```ts
// nitro.config.ts
import { defineNitroConfig } from 'nitropack/config'
import mcp from 'nitro-mcp-toolkit/module/nitro2'

export default defineNitroConfig({
  modules: [mcp({ name: 'my-server' })],
})
```

Use the same tools, resources, and prompts under `server/mcp`. Requires Nitro 2.13.4+ and Node 20.19+. Nitro 3 continues using `nitro-mcp-toolkit/module`.

The adapter keeps the application's H3 v1 separate from the toolkit's internal H3 v2. Middleware context and response headers are preserved, including when middleware reads the request body. Progress, notifications, and HTTP disconnect cancellation use the shared engine in both protocol modes.

MCP callbacks receive the engine's web-standard `McpEvent`: read `event.req`, `event.url`, and `event.context` there. Nitro 2's H3 v1 helpers can be used in the application's middleware and routes.

H3 v2 is now a toolkit dependency; applications do not need to install it as a peer. The toolkit's broadcast notifier is available as `event.context.mcp.notifier`, leaving the engine's `event.context.mcp.notify` function available for request notifications, progress, and logging. Update existing `event.context.mcp.notify.toolsChanged()` calls to `event.context.mcp.notifier.toolsChanged()`; `handler.notify` is unchanged.

## Discovery

Every file under these three directories is registered:

| Directory              | Holds                       |
| ---------------------- | --------------------------- |
| `server/mcp/tools`     | `defineMcpTool` exports     |
| `server/mcp/resources` | `defineMcpResource` exports |
| `server/mcp/prompts`   | `defineMcpPrompt` exports   |

A definition takes its `name` and `title` from its filename — `list-documentation.ts` becomes `list-documentation` and `List Documentation` — so most files never spell either out. Set `name` yourself and it wins, whatever the file is called.

Subdirectories are for your own sanity, not for the client: `tools/admin/purge.ts` is still the tool `purge`, and records `admin` as its group.

In development, adding or deleting a definition file is picked up without a restart.

Every build prints what each endpoint ended up serving, and warns when a route is mounted over a directory that holds nothing — which is what a definition sitting somewhere no `mcp()` looks at looks like from the outside.

### Directory overlays and generated modules

Pass multiple directories in priority order to share definitions across applications or layers:

```ts
mcp({ dir: ['server/mcp', 'layers/base/server/mcp'] })
```

The first directory containing a relative file wins: `server/mcp/tools/greet.ts` overrides `layers/base/server/mcp/tools/greet.ts`. Other definitions are inherited. Every directory is watched in development. Extensions come from the first directory containing an `extensions.*` file (or `plugins.*`, its former name); more than one in that directory remains an error.

Framework integrations can add generated modules alongside discovered files:

```ts
mcp({
  dir: 'server/mcp',
  include: {
    tools: ['#framework/generated-tool.ts'],
    resources: ['#framework/generated-resource.ts'],
    prompts: ['#framework/generated-prompt.ts'],
    plugins: ['#framework/plugins.ts'],
  },
})
```

Each tool, resource, or prompt module defaults to one definition. A plugins module defaults to a `defineMcpExtensions(...)` array, appended after the discovered extensions file; like `extensions.ts`, its h3-mcp plugins need the default engine. Module specifiers are imported as written, so Nitro virtual modules work too. Included definitions are additive; duplicate names still fail validation. Generated definitions can name themselves, or take their name and title from the module basename.

Use `dir: []` for a server composed entirely of included modules.

### Groups and tags

A definition can carry a `group` and free-form `tags`, on all three kinds:

```ts
export default defineMcpTool({
  group: 'admin', // overrides the group its directory implies
  tags: ['destructive', 'slow'],
  handler: () => purge(),
})
```

Both are advertised in the definition's `_meta`, so a client sees them in `tools/list` and can sort or filter on them. The group defaults to the subdirectory the file sits in, which is why most files only ever set `tags`.

Tools, resources (including templates), and prompts also accept custom `_meta` for client extensions:

```ts
export default defineMcpTool({
  _meta: { 'example.com/widget': { enabled: true } },
  handler: () => 'Ready',
})
```

Declared `group`, non-empty `tags`, and non-empty `scopes` take precedence over conflicting `_meta` entries. Metadata does not grant authorization; declare required scopes in the definition's `scopes` field.

### Plugins

> [!WARNING]
> Extensions are experimental. `defineMcpExtension`, `McpExtension`, `McpExtensionPlugin`, `defineMcpExtensions`, `extensions.ts` and `{ extensionPlugins }` may change in any release, including after 1.0.

`server/mcp/extensions.ts`, beside the three directories, installs protocol extensions on that endpoint. Extensions built with `defineMcpExtension`, such as `mcpTasks()` (SEP-2663 tasks), run on every [engine](#engines); [h3-mcp](https://mcp.h3.dev) plugins such as `mcpUi()` run on the default engine only. Its default export is the array:

```ts
// server/mcp/extensions.ts
import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

export default defineMcpExtensions([mcpTasks({ max: 100 })])
```

The helper only returns what it is given, but it is what checks the file: the generated handler is its only importer, and generated code is not typechecked with the app, so a misspelled `id` or hook would otherwise surface as a runtime failure.

A plugin is a live function, so it cannot be an `mcp()` option — those cross into generated code and are data only. The file is how one reaches a generated handler.

Like a definition, it belongs to whichever `mcp()` scans its directory: two servers get two plugin sets, and a server whose `dir` holds no such file installs none. `.js`, `.mts` and `.mjs` work too, one file per directory, and creating it in development is picked up without a restart. Every build names the file it installed alongside the counts it reports.

### Options

```ts
mcp({
  route: '/mcp', // where the endpoint is mounted
  dir: 'server/mcp', // where definitions are looked for
  name: 'my-server',
  version: '1.0.0',
  title: 'My Server',
  description: 'What a human reads in a client’s server list',
  icons: [{ src: 'https://example.com/icon.png', mimeType: 'image/png', sizes: ['64x64'] }],
  websiteUrl: 'https://example.com',
  browserRedirect: '/docs/mcp', // where a browser opening the endpoint goes; defaults to websiteUrl
  instructions: 'What the model is told about this server as a whole',
  era: 'dual', // or 'modern', for a 2026-07-28-only endpoint
  session: { enabled: true, maxSessions: 100 }, // legacy protocol sessions
  logging: true, // advertise client logging
  notifications: true, // advertise list-changed and resource-updated streams
  limits: { maxBodySize: 4 * 1024 * 1024 }, // engine request limits, in bytes
  origin: { allow: ['https://app.example.com'] }, // browser clients, see below
  auth: { tokens: [process.env.MCP_TOKEN!] }, // require a credential, see Authentication below
})
```

These cross into generated code, so they are data only. For runtime authentication, set `auth` to a file path as shown below.

Without `name` or `version`, the module reads the app's `package.json` at build time: `@acme/shop` is advertised as `shop`, with that package's version. When the app serves more than one endpoint, the route without its `mcp` segments is appended, so `/admin/mcp` becomes `shop-admin`. A missing name or a starter's (`nuxt-app`, `nitro-app`) falls back to `nitro-mcp-server`, and a handler built with `createMcpHandler` always does. Set `name` when the package name should not reach clients.

### Browser clients

MCP clients send no `Origin` header, so this decides one thing only: which **web pages** may drive your server. A page the app serves to itself over a loopback host is accepted, which is why a browser tool works in development with nothing to configure, and every other origin is refused — that is what stops a page on some other host from driving a server bound to localhost.

Deployed elsewhere, that page's origin has to be named:

```ts
mcp({ origin: { allow: ['https://app.example.com'] } })
```

An origin is matched exactly, scheme and port included. Pass `origin: false` to drop the check — reasonable for a public endpoint where a token, not the origin, is the boundary.

The loopback condition is the load-bearing part of the default: `Origin` can only be compared against the request's own origin when the host is a loopback address. Everywhere else the host comes from a header the caller sets, and DNS rebinding — the attack this check exists to stop — sends the attacker's hostname in both, so a bare same-origin comparison always agrees with itself.

### Limit available tools

Clients can send `X-MCP-Tools` with a comma-separated list of tool names to expose only those tools. Names must match `tools/list`. Unknown names return HTTP 400. Omit the header to keep the full catalog. Resources and prompts are unaffected.

```json
{
  "mcpServers": {
    "my-server": {
      "url": "https://example.com/mcp",
      "headers": {
        "X-MCP-Tools": "search-icons, get-component"
      }
    }
  }
}
```

`handler.definitions` is the full catalog either way — filter that array yourself for a JSON route; the header only changes what this request's MCP server registers.

### More than one server

Install the module again. Nitro only dedupes modules given as a path, so each call is its own server, with its own definitions.

```ts
export default defineConfig({
  modules: [
    mcp({ name: 'my-server', version: '1.0.0' }),
    mcp({ route: '/admin/mcp', dir: 'server/mcp-admin', name: 'my-admin', version: '1.0.0' }),
  ],
})
```

A server serves exactly what sits under its `dir`, so the admin tools above are not filtered out of `/mcp` — they were never part of it, and no definition can belong to a server it does not sit under. To serve one definition from two endpoints, point both instances at the same `dir`, or [wire a route by hand](#wiring-it-by-hand) and import the definitions you want.

### Listing what a server serves

A handler exposes the set it registered as plain JSON — the same set every client sees. Import it from `nitro-mcp-toolkit/servers`: the default instance is `mcp`, and any other route is the camelCase of its slug (`/admin/mcp` is `adminMcp`).

```ts
// server/routes/catalog.ts
import { mcp } from 'nitro-mcp-toolkit/servers'

export default defineHandler(() =>
  mcp.definitions.filter((definition) => definition.tags?.includes('public')),
)
```

Each entry carries `kind`, `name`, `title`, `description`, `group`, `tags`, any `scopes` it requires, the `uri` of a resource, and the `file` it was discovered in. There is no filtering API on purpose: every field is a plain value, so `Array.filter` covers groups, tags and kinds at once.

`mcp` is always typed. On Nitro 2, extra names such as `adminMcp` are added to the types Nitro generates. Nitro 3 release candidates no longer generate types, so there only `mcp` is typed; import another server from its handler id instead, which is typed for every route:

```ts
import adminMcp from '#mcp/admin-mcp/handler'
```

A handler mounted by hand exposes the same `definitions`, read off your own route.

### Install links and badges

`nitro-mcp-toolkit/install` builds the link that adds a server to Cursor or VS Code, and an SVG badge to put beside it. The module mounts no routes for them; add one only if you want it:

```ts
// server/routes/mcp/badge.svg.ts
import { mcpInstallBadge } from 'nitro-mcp-toolkit/install'

export default defineHandler(
  () =>
    new Response(mcpInstallBadge({ client: 'vscode' }), {
      headers: { 'content-type': 'image/svg+xml' },
    }),
)
```

```ts
// server/routes/mcp/install.ts
import { mcpInstallLink } from 'nitro-mcp-toolkit/install'
import { mcp } from 'nitro-mcp-toolkit/servers'

export default defineHandler((event) => {
  const link = mcpInstallLink({
    client: 'vscode',
    name: mcp.server.name,
    url: new URL('/mcp', event.url).href,
  })
  return new Response(`<a href="${link}">Install in VS Code</a>`, {
    headers: { 'content-type': 'text/html' },
  })
})
```

Browsers do not follow an HTTP redirect to `cursor:` or `vscode:` links, so serve them from a page. Badge colors accept bare hex digits only, and any other value uses the default.

## Tools

A tool is a function a client can call. Arguments are validated against `inputSchema` and typed from it.

```ts
import { defineMcpTool } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpTool({
  description: 'Search the catalogue',
  annotations: { readOnlyHint: true },
  inputSchema: z.object({
    query: z.string().describe('What to look for'),
    limit: z.number().default(10),
  }),
  handler: async ({ query, limit }) => {
    const rows = await db.search(query, limit)
    return rows // objects and arrays are serialized for you
  },
})
```

### Return values

Return whatever is natural; the toolkit builds the protocol result.

| You return                  | The client receives                 |
| --------------------------- | ----------------------------------- |
| `string`                    | one text block                      |
| `number`, `boolean`         | one text block, stringified         |
| `null`, `undefined`         | no content                          |
| object                      | `structuredContent` and its JSON    |
| array                       | one text block of JSON              |
| a full `CallToolResult`     | used as-is without an output schema |
| `imageResult(base64, mime)` | an image block                      |
| `audioResult(base64, mime)` | an audio block                      |

### Structured output

Declaring `outputSchema` narrows the handler's return type **and** routes a plain return into `structuredContent`, so the schema you advertise is the one you satisfy.

```ts
export default defineMcpTool({
  inputSchema: z.object({ weightKg: z.number(), heightM: z.number() }),
  outputSchema: z.object({ bmi: z.number() }),
  handler: ({ weightKg, heightM }) => ({ bmi: weightKg / heightM ** 2 }),
})
```

When a tool declares `outputSchema`, use `toolResult()` for a full protocol envelope. Plain objects always mean schema data, even if they contain `content` or `isError` fields:

```ts
import { defineMcpTool, toolResult } from 'nitro-mcp-toolkit'

const count = defineMcpTool({
  name: 'count',
  outputSchema: z.object({ n: z.number() }),
  handler: () =>
    toolResult({
      content: [{ type: 'text', text: 'One item' }],
      structuredContent: { n: 1 },
    }),
})
```

This also permits explicit `isError` results without treating their envelope as schema data. Existing full-result returns on tools with `outputSchema` need this wrapper.

A return that doesn't actually satisfy a declared `outputSchema` is a protocol error (`-32602`), not an `isError` result — the engine validates the advertised shape after the handler returns.

### Errors

Throw. A thrown error becomes an `isError` result rather than a transport failure, so the session survives. `HTTPError` from h3 keeps its message, status and data, at any status. Any other error is logged and answers the toolkit's evlog error `mcp.TOOL_FAILED` (`The tool "<name>" failed on the server.`, with its why and fix), so a failed query or a missing secret never reaches the model; with `NODE_ENV=development` the client gets its message instead.

```ts
import { HTTPError } from 'h3'

handler: async ({ id }) => {
  const order = await db.find(id)
  if (!order) {
    throw new HTTPError({ status: 404, message: `No order ${id}` })
  }
  return order
}
```

An evlog error (`createError` from `evlog`) keeps its status, and its `why`, `fix` and `link` reach the model on their own lines.

Resources and prompts don't have an `isError` field on the wire, so a thrown error there surfaces as a JSON-RPC-level error instead — the client's `readResource`/`getPrompt` call rejects rather than returning a result. A 4xx H3 or evlog error becomes `-32602` with its message (and the resource `uri`; a 2025-era client gets `-32002` for a resource, as its revision asks); anything else becomes `-32603` with its message kept on the server. The errors the toolkit raises itself, each with an id, `why` and `fix`, are listed at https://mcp-toolkit.nuxt.dev/1.x/reference/errors.

### Tracking tool calls

Every tool call that settles into a result fires `mcp:tool:called` on an endpoint `mcp()` serves, with the tool `name`, the `result` the client receives, `durationMs`, `responseBytes` (the result's UTF-8 size as JSON), `estimatedResponseTokens` (that size divided by 4, rounded up) and the `event`. A thrown error has already become an `isError` result, so the hook sees failures too. Subscribe from a Nitro plugin, for instance to send Vercel Custom Metrics with [`metric()`](https://vercel.com/docs/functions/functions-api-reference/vercel-functions-package):

```ts
// server/plugins/mcp-metrics.ts
import { metric } from '@vercel/functions'
import { definePlugin } from 'nitro'

export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('mcp:tool:called', ({ name, result, durationMs }) => {
    metric('mcp.tool.duration_ms', durationMs, {
      toolName: name,
      outcome: 'isError' in result && result.isError ? 'error' : 'success',
    })
  })
})
```

The same plugin can listen to `mcp:request`, `mcp:request:end`, `mcp:operation`, `mcp:operation:end` (every tool, resource, prompt and completion call, with its `outcome` and the original thrown `error`) and `mcp:auth` (authentication, authorization and scope decisions, never the credential). An error a listener throws is logged and never reaches the client.

### Observers, evlog and OpenTelemetry

A handler mounted by hand takes observers instead, and so does `defineMcpServer` in an index file. An observer hooks `request`, `operation` and `auth`; a start hook may return `{ end, run }`, where `run` wraps the work so a tracer can make its span active:

```ts
import { createMcpHandler, defineMcpObserver } from 'nitro-mcp-toolkit'

export default createMcpHandler({
  tools,
  observers: [
    defineMcpObserver({
      name: 'metrics',
      operation: (operation) => ({
        end: ({ outcome, durationMs }) => record(operation.name, outcome, durationMs),
      }),
    }),
  ],
})
```

Every endpoint also writes one OpenTelemetry server span per MCP message, such as `tools/call get-user`, to the tracer provider the app registers. Without one, spans go straight to Vercel's tracing on Vercel, and nothing is recorded elsewhere. Spans join the request's trace, link the client's `traceparent` from `_meta`, parent the spans your handler creates, and carry the `vercel.rpc.*` attributes Vercel's MCP observability reads. When the app has `@vercel/otel` installed, `mcp()` registers it at startup on the `vercel` preset, unless the app registered a provider, so the app's own spans are exported too. Add a sampling rule under **Settings > Tracing** in the Vercel project to keep the traces. `tracing: { captureArguments, captureResult, route }` records more; `tracing: false` turns spans off.

`intent: true` on `mcp()`, an index file or `createMcpHandler` asks agents why they call each tool: every tool advertises an optional `context` argument, removed before the tool's schema validates the rest, so strict schemas still accept the call and the handler never sees it. Observers read the scrubbed text, at most 2048 characters, as `operation.intent`; evlog and the built-in spans record it as `mcp.tool.intent`. A tool that declares its own `context`, or whose input schema is a union or `$ref`, is skipped with a warning. `model: true` does the same with an optional `llm_model` argument, the feedback tool included; observers read `operation.model` (`{ name, source }`), a model Codex sends in `_meta` is read even without the option and wins, and evlog and spans record `mcp.client.model`.

`posthog(client, options)` from `nitro-mcp-toolkit/posthog` sends `$mcp_tool_call`, `$exception`, `$mcp_feedback`, `$mcp_tools_list`, `$mcp_resource_read` and `$mcp_initialize` events in PostHog MCP Analytics' schema through a `posthog-node` 6 client you create, so the toolkit takes no PostHog dependency. Arguments and results are sent only with `payloads: true`, after PostHog's redaction and size limits; intent, error text and feedback are scrubbed. `identify` attributes calls to a person (anonymous events create no person profile), and `flush: true` flushes through `event.waitUntil` on serverless runtimes.

`clerkAnalytics(options)` from `nitro-mcp-toolkit/clerk` sends tool calls, resource reads, prompt gets, client connections, list requests and auth failures to Clerk's MCP analytics with the instance's secret key (`CLERK_SECRET_KEY`), with the Clerk user, OAuth client, token and organization of callers the `clerk()` adapter verified, and stores feedback reports on the instance. It never sends arguments, results, URIs or error messages, and batches events from requests that end together, kept alive through `event.waitUntil`. `clerkFeedback()` is a feedback destination that stores reports on Clerk without analytics.

One observer ships as a subpath with an optional peer dependency:

- `evlog()` from `nitro-mcp-toolkit/evlog` (evlog 2.38 or later) puts MCP fields on evlog's wide event, under OpenTelemetry MCP semantic-convention names. With evlog's Nitro module it joins the event that module writes, so `useLogger(event)` in a tool adds to the same event; `mcp()` installs it whenever that module is present, and `mcp({ evlog: false })` leaves it out. Elsewhere it creates and emits the request logger itself. Argument and result capture is opt-in and runs evlog's `redact` rules first.

`otel()` from `nitro-mcp-toolkit/otel` types the `tracing` options against `@opentelemetry/api`, to pass your own tracer. `registerVercelOTel()` from `nitro-mcp-toolkit/vercel` registers `@vercel/otel` by hand.

## Resources

A resource is data addressed by URI. Return a string for the simple case.

```ts
import { defineMcpResource } from 'nitro-mcp-toolkit'

export default defineMcpResource({
  uri: 'docs://changelog',
  mimeType: 'text/markdown',
  handler: () => readFile('CHANGELOG.md', 'utf8'),
})
```

Pass a `uriTemplate` for a family of URIs. `list` powers discovery and `complete` powers argument autocompletion in clients.

```ts
import { defineMcpResource } from 'nitro-mcp-toolkit'

export default defineMcpResource({
  uriTemplate: 'docs://{slug}',
  list: () => pages.map((slug) => ({ name: slug, uri: `docs://${slug}` })),
  complete: (ctx) => ({
    values: pages.filter((page) => page.startsWith(ctx.argument.value)),
  }),
  handler: (uri, { slug }) => renderPage(String(slug)),
})
```

## Prompts

A prompt is a reusable message template. Return a string for a single user message, or a full result for a conversation.

```ts
import { defineMcpPrompt } from 'nitro-mcp-toolkit'
import { z } from 'zod'

export default defineMcpPrompt({
  inputSchema: z.object({
    text: z.string(),
    // Prompt arguments arrive as strings on the wire.
    words: z.coerce.number().default(50),
  }),
  handler: ({ text, words }) => `Summarize the following in ${words} words:\n\n${text}`,
})
```

A static prompt with no arguments or logic can be a Markdown file under `server/mcp/prompts/<name>.md`. Optional YAML frontmatter accepts only `name`, `title`, and `description`; the body is inlined at build time and returned verbatim as one `user` message:

```md
---
name: design_system
description: Style UI with the design system
---

Read https://example.com/design.md before you build any UI.
```

## The event

Every handler receives the `H3Event` serving the request as its last argument — the only argument when there is no input schema. It is the same event driving the rest of Nitro: headers, cookies, `waitUntil`, `event.context` as populated by your own middleware.

```ts
handler: (event) => {
  const token = event.req.headers.get('authorization')
  return { path: event.url.pathname, era: event.context.mcp.era }
}
```

Everything specific to this call — as opposed to the request in general — sits under `event.context.mcp`:

| Field            | What it is                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `signal`         | Aborts when the response stream closes, or a legacy client cancels it within its session          |
| `era`            | `'modern'` or `'legacy'`, the revision this client negotiated                                     |
| `notify`         | Push a list-changed or resource-updated event — see [Change notifications](#change-notifications) |
| `inputResponses` | Answers the client echoed back on a multi-round-trip retry                                        |
| `requestState`   | Opaque server state the client echoed back — treat it as attacker-controlled                      |

`H3Event['context']['mcp']` is optional in general — most events on the app never go through this package. A `defineMcpTool`/`defineMcpResource`/`defineMcpPrompt` handler's own `event` is typed narrower (`McpEvent`, exported for when you need to name it), so `event.context.mcp` needs no `!` or guard there. Reach for one only where the event is a plain `H3Event` instead — [wiring a route by hand](#wiring-it-by-hand) before the handler runs, or a route unrelated to this endpoint.

### Multi-round-trip

A tool can pause mid-call and ask the client for something — confirmation, a sample, a root listing — then pick up where it left off once the answer arrives. `inputRequired` and `mcpElicit` build that exchange; `getInputResponses` / `getMissingInputs` read it back. `getElicitedContent` is the shortcut for an idempotent form (it collapses missing, declined, and cancelled into `undefined`, so a refusal looks like a first visit and is asked again).

```ts
import { defineMcpTool, getInputResponses, inputRequired, mcpElicit } from 'nitro-mcp-toolkit'
import { z } from 'zod'

const requests = {
  confirm: mcpElicit({
    message: 'Delete this?',
    requestedSchema: {
      type: 'object',
      properties: { confirm: { type: 'boolean' } },
      required: ['confirm'],
    },
  }),
}

export default defineMcpTool({
  inputSchema: z.object({ id: z.string() }),
  handler: ({ id }, event) => {
    const answer = getInputResponses(event, requests).confirm
    if (answer === undefined) {
      return inputRequired(event, { inputRequests: requests })
    }
    if (answer.action !== 'accept' || !answer.content?.confirm) {
      return 'cancelled'
    }

    return db.delete(id)
  },
})
```

`canRequestInput` / `getSupportedInputs` are the same capability check `inputRequired` runs, without the throw — use them when the handler can degrade instead of erroring. `event.context.mcp.inputResponses` and `requestState` are the raw fields for anything the helpers don't cover.

`requestState` is opaque, server-minted state the client echoes back verbatim — treat it as attacker-controlled input on the way back in. `defineRequestState` is an HMAC-SHA256 codec for that: seal on the way out, open on the way back, and reject anything that fails verification.

## Change notifications

Notifications are off by default so endpoints that never push changes do not hold idle `subscriptions/listen` streams open. Set `notifications: true` on the server to advertise list-changed and resource-updated support.

`event.context.mcp.notifier` tells clients a list changed or a resource updated, from inside a handler on the same server:

```ts
handler: ({ id }, event) => {
  db.delete(id)
  event.context.mcp.notifier.resourcesChanged()
  return 'done'
}
```

`notify.toolsChanged()`, `promptsChanged()` and `resourcesChanged()` take no arguments; `resourceUpdated(uri)` names the one that changed. From outside a handler — a cron job, a webhook route — there is no `event.context.mcp` to reach: that event never passed through this MCP server, so it was never attached one. Import the handler directly instead; it carries the same methods as `handler.notify`.

```ts
// server/routes/webhook.ts
import { mcp } from 'nitro-mcp-toolkit/servers'

export default () => {
  mcp.notify.resourcesChanged()
}
```

## Wiring it by hand

The same handler mounts on Nitro 2 and Nitro 3: it accepts an H3 v1 event as well as an H3 v2 one, so a Nitro 2 route can `export default createMcpHandler(...)` too.

The module is convenience, never a requirement: `createMcpHandler` returns a value that **is** a Nitro route handler, so a route is all it takes. Reach for this when a server needs something the module's data-only options cannot carry.

```ts
// nitro.config.ts — Nitro only scans for file-based routes once you opt in
export default defineConfig({ serverDir: 'server' })
```

```ts
// server/routes/mcp.ts
import { createMcpHandler, defineMcpTool } from 'nitro-mcp-toolkit'

const greet = defineMcpTool({ name: 'greet', handler: () => 'Hello!' })

export default createMcpHandler({ name: 'my-server', version: '1.0.0', tools: [greet] })
```

Handwritten definitions name themselves, since no filename is there to do it.

The handler also exposes a web-standard `fetch`, so it mounts anywhere else too — `new H3().all('/mcp', handler)`, or straight onto any fetch-native runtime. Pass `{ extensionPlugins }` (`McpHandlerSetup`) as the second argument to install [h3-mcp](https://mcp.h3.dev) extensions such as tasks or MCP Apps, or `{ engine, plugins }` to serve with another [engine](#engines). Like `extensions.ts`, this is experimental.

Framework adapters can pass request context by reference with `handler.fetch(request, context)`:

```ts
const context = { user: authenticatedUser }
const response = await handler.fetch(request, context)
```

Authenticate before calling the handler. Shared definitions receive the current request's context on each invocation; use a separate context for each request. Errors thrown with H3 v1 or v2, including Nuxt's `createError`, keep their status and `data` in the tool result. Any other error, such as a failed `$fetch` call, reports only its message, so an upstream response body never reaches the client.

Extension authors can import the engine's `StandardTypedV1`, `ResourceLink`, and `EmbeddedResource` types from `nitro-mcp-toolkit`.

## Engines

> [!WARNING]
> Choosing an engine is experimental. The engine contract (`defineMcpEngine`, `McpEngine`, `McpCatalog*`) may change in any release.

The toolkit builds each endpoint's catalog once, with scopes, result coercion and observers already applied, and hands it to a protocol engine. [h3-mcp](https://mcp.h3.dev) is the default. The official [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) is the alternative, once `@modelcontextprotocol/server` is installed:

```ts
// nitro.config.ts
mcp({ engine: 'sdk' })
```

```ts
// or by hand
import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'

export default createMcpHandler({ tools })
```

Definitions, authentication, OAuth, scopes, `X-MCP-Tools`, `handler.notify` and the multi-round-trip helpers behave the same on both. An app bundles only the engine it uses: the `engines/sdk` entry's `createMcpHandler` leaves h3-mcp's handler out, while passing `{ engine }` to the root `createMcpHandler`, which is how a third-party engine plugs in, also keeps the default one.

|                                                           | h3-mcp                   | SDK                                             |
| --------------------------------------------------------- | ------------------------ | ----------------------------------------------- |
| 2026-07-28 and stateless 2025 clients                     | Yes                      | Yes                                             |
| Legacy sessions, `era: 'legacy'`                          | Yes                      | Yes                                             |
| Extensions (`defineMcpExtension`, `mcpTasks()`)           | Yes                      | Yes                                             |
| h3-mcp plugins                                            | Yes                      | Refused when the handler is created             |
| Batched cancellation without sessions                     | HTTP 400                 | Acknowledged; each request has its own instance |
| A modern header on a request without its `_meta` envelope | Served as a 2025 request | HTTP 400, as the spec asks                      |
| Minimal bundle, gzip                                      | about 24 KB              | about 68 KB with zod external                   |

## Authentication

When neither the endpoint nor the application uses OAuth/JWT helpers, Nitro production builds omit the toolkit's unused `jose` files. Applications that use JWT verification retain the required code. This reduces deployment output; `jose` remains an installed package dependency.

File-discovered servers can import their authentication options from a server-only module. Relative paths resolve from the project root:

```ts
// nitro.config.ts
export default defineConfig({
  modules: [mcp({ auth: './server/mcp/auth.ts' })],
})
```

```ts
// server/mcp/auth.ts
import { defineMcpAuth } from 'nitro-mcp-toolkit'

export default defineMcpAuth({
  schemes: ['bearer'],
  validate: (credential, event) => verifyAccessToken(credential.token, event),
})
```

`verifyAccessToken` is your application service and must return a boolean. The options are typed as `McpAuthOptions`; each request still authenticates, including legacy clients. Credentials read by the runtime module stay out of generated module configuration. A missing file fails setup; an invalid default export refuses requests. Nuxt uses the same reference in `mcp.servers.admin.auth`, with Nuxt aliases supported.

Off by default — many MCP endpoints sit behind a gateway that already authenticates. Turn it on and every request to the route, `POST`, `GET` and `DELETE` alike, must present a credential:

```ts
createMcpHandler({
  name: 'my-server',
  auth: { tokens: [process.env.MCP_TOKEN!] },
  tools: [greet],
})
```

With no `schemes` given, both are accepted: `Authorization: Bearer <token>` and `x-api-key: <token>`. Pass `schemes: ['api-key']` (with an optional `header`, default `x-api-key`) to accept only one form.

For dynamic credentials — a JWT, a per-tenant key, a lookup — validate yourself. The callback receives the parsed credential and the event, and returns a boolean; stashing whatever you resolve directly on `event.context` is how it reaches your handlers, since auth runs before any of them:

```ts
createMcpHandler({
  auth: {
    schemes: ['bearer'],
    validate: async (auth, event) => {
      const claims = await verifyJwt(auth.token)
      if (!claims) return false
      event.context.tenant = claims.tenant
      return true
    },
  },
})
```

Enabling `auth` requires at least one of `tokens` or `validate` — a config with neither throws when the handler is built, rather than accepting everything. A missing or invalid credential gets a `401` with a `www-authenticate` header and no JSON-RPC body, since the request never reached the protocol layer.

`auth` answers "may this caller talk to this endpoint" — nothing more. A valid credential otherwise reaches every tool and resource the server declares. To narrow that per operation, declare [scopes](#per-definition-scopes) on the definitions, or check inside your `validate` callback and your handlers.

### OAuth 2.1 resource server

Nuxt 4.6 or later exposes this same configuration through `mcp.oauth` or each `mcp.servers` entry. See the [Nuxt OAuth guide](https://mcp-toolkit.nuxt.dev/getting-started/oauth) for discovery, scopes, and provider setup.

This package is the **resource server**, not the authorization server. It does not mint tokens, serve a login page, or speak DCR. Pair it with an authorization server — Clerk, Okta, WorkOS, Auth0, or [Better Auth's MCP plugin](https://www.better-auth.com/docs/plugins/mcp).

`mcp({ oauth })` is the usual path: JWT access tokens, file-based definitions, RFC 9728 metadata mounted for you. Verified claims land on `event.context.oauth`. `iss` must equal `issuer`, `aud` defaults to `resource`, and the JWKS is discovered from the issuer's metadata unless `jwt.jwks` pins it. The scopes definitions declare are advertised automatically; `extraScopes` adds to them, `scopes` replaces them. JWTs must carry a nonempty `sub` and an `exp`. `jwt.audience: false` requires a `verify` callback that checks resource binding itself; an `azp` allowlist identifies clients, not the resource a token may access. An empty `authorizedParties` list denies every token.

`resource` defaults to the route of the `mcp()` serving it, on the site's public origin: `NITRO_PUBLIC_SITE_URL` (or `NUXT_PUBLIC_SITE_URL`), then `VERCEL_PROJECT_PRODUCTION_URL` in production and `VERCEL_BRANCH_URL` in previews, then `http://localhost:$PORT` in development. The origin is resolved when the handler starts and never read from the request's `Host`; with none configured, startup fails with `mcp.UNKNOWN_SITE_ORIGIN`. A path in `resource`, `issuer` or `jwt.jwks` resolves on the same origin. `createMcpHandler` has no route to default to, so it requires `resource`.

Connectors live on their own subpaths (`nitro-mcp-toolkit/oauth/better-auth`, `/clerk`, `/okta`, `/workos`) so an app that uses none of them never loads them. Each returns plain options for `oauth`, and accepts `resource`, `serviceTokens`, `scopes` and `extraScopes`.

#### Better Auth

```ts
import { betterAuth } from 'nitro-mcp-toolkit/oauth/better-auth'

mcp({ oauth: betterAuth() })
```

The issuer defaults to `/api/auth` on the site origin, the `iss` Better Auth's OAuth provider writes unless its JWT plugin sets `jwt.issuer`, and the JWKS to `/api/auth/jwks`; `issuer`, `basePath` and `jwks` override them. Clients discover that issuer at `/.well-known/oauth-authorization-server/api/auth`, which the app serves with Better Auth's `oauthProviderAuthServerMetadata`. List `offline_access` in the Better Auth plugin's `scopes`, or clients get no refresh token. Tokens must be `at+jwt` with `azp`, bound to the resource. `better-auth` itself is not needed on the MCP side.

#### Clerk

```ts
import { clerk } from 'nitro-mcp-toolkit/oauth/clerk'

mcp({
  oauth: clerk(),
})
```

Issuer and JWKS come from `CLERK_PUBLISHABLE_KEY` or `NUXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. The token must have `aud` equal to `resource`. Configure your token issuance accordingly; a Clerk session or OAuth token without that audience is refused. `authorizedParties` adds an `azp` allowlist but cannot replace audience validation. RFC 8414 metadata is proxied from Clerk so older MCP clients that look on the resource origin still discover it.

```ts
defineMcpTool({
  name: 'whoami',
  handler: (event) => event.context.oauth?.sub ?? 'anonymous',
})
```

A 401 then answers with `WWW-Authenticate: Bearer realm="mcp", resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp"`. Enable CIMD (or DCR only if the client cannot do CIMD) on the Clerk [OAuth applications](https://dashboard.clerk.com/~/oauth-applications) page so clients can register.

#### Okta

Custom authorization servers only (org-server tokens are opaque). JWKS is `{issuer}/v1/keys`. `OKTA_DOMAIN` or `OKTA_ISSUER` fill in what you omit.

```ts
import { okta } from 'nitro-mcp-toolkit/oauth/okta'

mcp({
  oauth: okta({ domain: 'acme.okta.com' }),
})
```

#### WorkOS

Use WorkOS Connect access tokens from your AuthKit issuer. Set `WORKOS_AUTHKIT_ISSUER` (for example `https://acme.authkit.app`) or pass `issuer`. Configure the MCP URL as a [WorkOS Resource Indicator](https://workos.com/docs/authkit/mcp). JWKS is `${issuer}/oauth2/jwks`; `aud` must match `resource`. Existing `clientId` / `WORKOS_CLIENT_ID` configuration must migrate: session tokens and tokens with the environment client ID as audience are refused.

```ts
import { workos } from 'nitro-mcp-toolkit/oauth/workos'

mcp({
  oauth: workos(),
})
```

#### Any other JWT issuer

```ts
mcp({
  oauth: { issuer: 'https://auth.example.com' },
})
```

#### Opaque tokens, or extra checks

`verify` in the endpoint's `index.ts`, or in a route file. With `verify` alone no JWT check runs, so audience validation belongs inside `verify` — otherwise a token minted for another service is accepted.

```ts
import { createMcpHandler, defineMcpTool } from 'nitro-mcp-toolkit'

const mcp = createMcpHandler({
  oauth: { resource: 'https://api.example.com/mcp', issuer: 'https://auth.example.com' },
  tools: [defineMcpTool({ name: 'who', handler: (event) => event.context.oauth?.email })],
})

export default mcp
```

Mount `mcp.oauth.metadataHandler` on `mcp.oauth.metadataPath` if you are not using `mcp()`.

### Per-definition scopes

All three helpers take `scopes`. A call is refused unless the access token carries **every** scope listed:

```ts
export default defineMcpTool({
  scopes: ['todos:write'],
  inputSchema: z.object({ id: z.string() }),
  handler: ({ id }) => remove(id),
})
```

The scopes are read off the verified claims on `event.context.oauth`: `scope`, space-delimited as RFC 6749 writes it, and `scp`, which Okta and Entra ID send as a string or an array. A refusal is a JSON-RPC error naming the scopes that were missing — under HTTP 403 on the modern revision, and in the `200` stream that a legacy request gets for every error:

```json
{
  "code": -32003,
  "message": "The tool \"remove-todo\" requires todos:write.",
  "data": { "requiredScopes": ["todos:write"], "missingScopes": ["todos:write"] }
}
```

**A scoped definition is still listed.** `tools/list` shows it to every caller, and the scopes come back in its `_meta` so a client can say why a call would fail. Static metadata stays visible. Resource-template `list` and `complete` callbacks, and prompt-argument `complete` callbacks, also require the definition’s scopes. If any template enumeration lacks scopes, `resources/list` fails before that template’s callback runs; it does not return a partial catalog. The reason static listings stay visible is the engine's order: a handler's options resolve before the request is authenticated, so nothing that builds a listing has seen the token yet. Treat `scopes` as authorization, not as concealment — if a tool's _existence_ is sensitive, put it on a second endpoint behind its own `auth`.

It fails closed: a definition that declares `scopes` on an endpoint with no OAuth has no claims to satisfy it, so every call is refused. `handler.definitions` reports the scopes too, so a catalog route can group by them.

### Zero-config: `mcp()`

`mcp()` accepts static authentication options or an `auth` file reference. Direct options cross into generated code as JSON; runtime files carry live callbacks. `oauth` generates JWT verification and protected-resource metadata. Omit both and that server stays open:

```ts
// nitro.config.ts
export default defineConfig({
  modules: [
    mcp({ name: 'my-server', version: '1.0.0' }), // no `auth`: open
    mcp({
      route: '/admin/mcp',
      dir: 'server/mcp-admin',
      auth: './server/mcp-admin/auth.ts',
    }),
  ],
})
```

For a `validate` callback or private runtime credentials, use an [authentication file](#authentication) while keeping discovery. Direct static token options embed their values at build time. Other live callbacks can still use `createMcpHandler` in a route file.

## Testing

`nitro-mcp-toolkit/testing` connects a real MCP client to your handler in memory. Install its optional peer `@modelcontextprotocol/client@^2` in your test project. No port, no build, no HTTP server.

```ts
import { createMcpTestClient, textOf } from 'nitro-mcp-toolkit/testing'
import { expect, it } from 'vitest'
import handler from '../server/routes/mcp'

it('greets', async () => {
  await using client = await createMcpTestClient(handler)

  const result = await client.callTool({ name: 'greet', arguments: { name: 'Ada' } })

  expect(textOf(result)).toBe('Hello Ada!')
})
```

The client closes itself when it leaves scope, so a failing assertion cannot leak it. `textOf` reads the text out of a tool call, a resource read or a prompt alike, for when the shape of the content blocks is not what you are asserting.

Pass `{ era: 'legacy' }` to test the 2025 path. A credential is a header:

```ts
await using client = await createMcpTestClient(handler, {
  headers: { authorization: 'Bearer secret' },
})
```

The same subpath exports helpers that talk to `handler.fetch` directly without requiring `@modelcontextprotocol/client`:

- `structuredOf<T>(result)` extracts typed `structuredContent` and throws if absent.
- `invokeMcpTool(tool, args?, { era?, headers?, url?, context? })` runs a single `defineMcpTool` through the real MCP pipeline in memory.
- `auditMcpHandler(handler, options?)` checks `tools/list` byte/token budgets, descriptions, behavioral `annotations`, parameter descriptions, root `type: "object"`, unreferenced `$defs`, optional live `inputExamples` execution, and prompt tool references.
- `toAiSdkTools(handler, { era?, headers?, url? })` bridges an in-memory handler into a Vercel AI SDK `ToolSet` for `generateText` and Evalite without an HTTP server.

## Protocol revisions

The handler serves 2026-07-28 and, by default, also answers 2025-era clients (`era: 'dual'`). Pass `era: 'modern'` for a 2026-07-28-only endpoint.

```ts
export default createMcpHandler({ name: 'my-server', version: '1.0.0', era: 'modern' })
```

Note that MCP clients still negotiate the 2025 revision by default, so a client must opt in to the modern path. The toolkit exports `MODERN_PROTOCOL_VERSION` to pin it.

## Runtimes

The runtime uses web-standard APIs and adds no Node built-ins. Packed-package smoke checks cover Node 24.19.0, Deno 2.9.6, Bun 1.4.0 and Cloudflare's workerd (through Miniflare 5.20261207.1) at compatibility date `2026-08-03`, the last one before workerd turns on Node.js APIs by default, so the Worker runs with no `process`, `Buffer` or `node:` modules. They exercise both protocol revisions, schemas, resources, prompts, opaque-token OAuth, origin checks and tool selection. They do not establish provider-login or deployed-host compatibility.

Bun 1.3.14 fails legacy requests after a size-limited body is cloned; the same checks pass on Bun 1.4.0. Use the tested version or rerun the checks on your deployment's runtime.

A separate Worker entry (`test/fixtures/consumer/worker.ts`) invokes the same runtime checks. `MCP_TEST_RUNTIMES=workerd pnpm test:package` bundles it from the packed package and runs it in workerd; to try it by hand, build the package, run it with Wrangler and request the printed URL:

```sh
wrangler dev packages/nitro-mcp-toolkit/test/fixtures/consumer/worker.ts --compatibility-date 2026-08-03
```

A successful response is `MCP runtime checks passed`.

Windows is supported: discovery, the imports generated from the paths it finds, and the dev watcher all speak `/` there, and a CI job keeps it that way.

## Composition

Export definitions directly and import the application services they call:

```ts
// server/mcp/tools/account.ts
import { defineMcpTool } from 'nitro-mcp-toolkit'
import { accounts } from '../../services/accounts'

export default defineMcpTool({
  name: 'account',
  scopes: ['account:read'],
  handler: (event) => accounts.nameFor(event.context.oauth!.sub!),
})
```

Compose an endpoint with ordinary imports and arrays. Tools, resources and prompts accept readonly collections too; definitions can be reused across endpoints.

```ts
// server/routes/mcp.ts
import { createMcpHandler } from 'nitro-mcp-toolkit'
import account from '../mcp/tools/account'
import { oauth } from '../utils/oauth'

export default createMcpHandler({
  auth: oauth.auth,
  tools: [account],
})
```

With file discovery, `mcp()` generates the registration instead. Keep shared collections outside the scanned definition directories; each discovered file exports one definition. Put business logic in services that routes, jobs and MCP handlers can call independently. Read the current user and tenant from the request context, rather than capturing them in a shared definition. Each endpoint supplies its own notifier when it invokes a shared definition.

## Application security

Pair protected definitions with a verifier that establishes `sub`. Scopes authorize an operation; application queries must still enforce the verified user and tenant on every row, resource URI and completion lookup. Client arguments and `X-MCP-Tools` are not identity or tenant boundaries. Catalog metadata is visible to authenticated callers; `handler.definitions` is the full catalog.

Thrown tool error messages, and `HTTPError.data`, are returned to the caller. Catch internal datastore or provider failures at the application boundary and return a deliberate public error. Do not include secrets in errors.

`defineRequestState` signs continuation state but does not encrypt it or make it single-use. Bind state to the authenticated user, tenant and operation, choose an expiry, and use application storage when replay must be prevented. Reauthorize the operation when a continuation resumes.

`handler.notify` broadcasts to subscribers of that handler. Use separate authorized endpoints or an application-controlled subscription filter for tenant-specific notifications; do not broadcast sensitive resource identifiers across tenants.

## Distribution checks

The optional Nitro peer accepts the tested `3.0.260610-beta` and `3.0.261103-rc` (the release Nuxt 4.7 requires), and stable `3.x`. `pnpm test:package` packs the package, installs it with ordinary npm peer resolution outside the workspace, checks a runtime-only install, checks public declarations, and builds the real playground with both protocol eras and its protected admin endpoint. It uses Node 24 or later to run TypeScript directly. Set `MCP_TEST_RUNTIMES=bun,deno` to run the same smoke checks with those executables on `PATH`, and add `workerd` to run them in a Worker; the script installs Miniflare in the throwaway consumer. CI runs all three. Declaration checking currently uses `skipLibCheck` because the upstream H3 declarations reference optional host-runtime types.

For catalog comparisons between Git revisions, run `pnpm bench:nitro <baseline-ref> [candidate-ref]`. See [the benchmark workflow and methodology](https://github.com/nuxt-modules/mcp-toolkit/tree/main/packages/nitro-mcp-toolkit/benchmarks).

For production consumer size, startup samples and HTTP CPU profiles, run `pnpm bench:consumer HEAD --profile` from this repository. See [benchmark methodology](./benchmarks/README.md#built-consumers-and-http-profiles) for scope and reproduction.

## License

[MIT](https://github.com/nuxt-modules/mcp-toolkit/blob/main/LICENSE)
