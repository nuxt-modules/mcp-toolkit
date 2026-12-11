# Middleware and hooks — 1.0

## Run ordinary server middleware

Nuxt middleware runs before the MCP endpoint. The adapter preserves its context on the shared request event.

```ts [server/middleware/request-timing.ts]
import { defineEventHandler } from 'nuxt/server'

export default defineEventHandler((event) => {
  event.context.requestStartedAt = performance.now()
})
```

An application authentication service can also populate verified context. Never derive authorization from an unverified role header, supplied user ID, or arbitrary metadata.

## Authenticate the MCP endpoint

```ts [server/mcp/index.ts]
import { defineMcpServer } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpServer({
  oauth: { issuer: 'https://auth.example.com' },
})
```

Endpoint OAuth validates access tokens before operations run. Define required `scopes` on tools, resources, and prompts, and constrain private application queries to the current verified identity. A static `auth.tokens` list is also available for endpoint credentials.

Native middleware that blocks discovery metadata or replaces a 401 challenge can prevent OAuth clients from discovering the authorization server. Keep protected-resource metadata publicly discoverable and let the endpoint's OAuth integration produce the challenge.

## Read the explicit MCP event

```ts [server/mcp/tools/request-language.ts]
import { defineMcpTool } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpTool({
  description: 'Read this request language preference',
  handler: event => ({ language: event.req.headers.get('accept-language') }),
})
```

Input tools receive `(args, event)`; no-input tools receive `event`. The MCP event uses H3 v2 even on a Nitro 2 host, so read the request from `event.url` (URL, origin, query) and `event.req.headers`, and call `useRuntimeConfig()` from `nuxt/server` without an event. On Nuxt 4 with Nitro 2, H3 v1 helpers such as `getRequestURL(event)`, `getHeader(event, name)` and `useRuntimeConfig(event)` fail type checking (`TS2345`); the event helpers of `nuxt/server` type-check but are H3 v1 underneath. Both read `event.node`, which exists only when the request arrived over HTTP, so they throw under `createMcpTestClient` and `handler.fetch()`. Pass extracted values, not the event, to application services and H3 v1-only libraries; do not force the type with a cast. See [H3 v1 and v2](https://mcp-toolkit.nuxt.dev/1.x/advanced/runtime/request-context#h3-v1-and-v2).

The old endpoint `middleware(event, next)` option and `extractToolNames` helper are removed. Use native middleware for host concerns, endpoint authentication for access, and [hooks and observers](https://mcp-toolkit.nuxt.dev/1.x/observability/hooks-observers) for operation metrics. Read protocol context in the callback rather than consuming the request body in middleware.

## Observe requests and calls

Configured endpoints call Nitro runtime hooks: `mcp:request`, `mcp:request:end`, `mcp:operation`, `mcp:operation:end`, `mcp:auth`, and `mcp:tool:called`. They fire the same way on the h3-mcp and SDK engines. In a Nuxt 4/Nitro 2 application:

```ts [server/plugins/mcp-metrics.ts]
import { defineNitroPlugin } from 'nitropack/runtime'

export default defineNitroPlugin((app) => {
  app.hooks.hook('mcp:operation:end', ({ operation, end }) => {
    console.info({ method: operation.method, name: operation.name, outcome: end.outcome, durationMs: end.durationMs, responseBytes: end.responseBytes })
  })
})
```

`end.responseBytes` is the result's UTF-8 size as JSON and `end.estimatedResponseTokens` that size divided by 4, rounded up; use them to find tools whose results fill the agent's context.

For Nitro 3, register the same hooks with `definePlugin` from `nitro`.

`end.outcome` is `success`, `tool_error` (a returned `isError`), `error` (the handler threw; `end.error` is the original value), `refused` (missing scope), `cancelled`, or `input_required`. `operation.arguments` is user data: redact it before logging. No payload carries the credential, but `event` holds raw headers, so never log `event` whole. A listener error is logged and never reaches the client.

## Observe a composed route or an index file

A composed route does not call the Nitro hooks. It takes observers, and so does `defineMcpServer` in an endpoint's `index.ts`:

```ts [server/mcp/index.ts]
import { defineMcpObserver, defineMcpServer } from '@nuxtjs/mcp-toolkit/server'

export default defineMcpServer({
  observers: [defineMcpObserver({
    name: 'metrics',
    operation: operation => ({ end: ({ outcome, durationMs }) => console.info({ name: operation.name, outcome, durationMs }) }),
  })],
})
```

`createMcpHandler({ ..., observers: [metrics] })` takes the same array. `onToolCall` was replaced by `observers`.

Built-in observers: `evlog()` from `@nuxtjs/mcp-toolkit/evlog` puts MCP fields on evlog's wide event. It is on by default when `evlog/nuxt` is installed; `mcp: { evlog: false }` turns it off. OpenTelemetry spans are built in: one server span per MCP message, written to the app's tracer provider, or straight to Vercel's tracing on Vercel when there is none. Configure them with `mcp: { tracing: { captureArguments, captureResult, route } }`, or `tracing: false`; `otel()` from `@nuxtjs/mcp-toolkit/otel` types those options. Argument and result capture is opt-in for both. `mcp: { intent: true }` (or `intent` on `defineMcpServer`/`createMcpHandler`) advertises an optional `context` argument on every tool, strips it before validation and the handler, scrubs it and hands it to observers as `operation.intent`; evlog and spans record it as `mcp.tool.intent`. Tools that declare their own `context`, and union or `$ref` input schemas, are skipped with a warning. `mcp: { model: true }` adds an optional `llm_model` argument the same way (the feedback tool gets `llm_model` but not `context`), read as `operation.model` (`{ name, source }`); Codex's `_meta` model is read without the option (including on `send-feedback`) and wins. evlog and spans record `mcp.client.model`, PostHog `$mcp_llm_model`. `posthog(client)` from `@nuxtjs/mcp-toolkit/posthog` sends `$mcp_tool_call`, `$exception`, `$mcp_feedback`, `$mcp_tools_list`, `$mcp_resource_read` and `$mcp_initialize` to PostHog MCP Analytics through the app's `posthog-node` 6 client; add it to `observers` in `server/mcp/index.ts`. It sends arguments and results only with `payloads: true`, redacted; use `flush: true` on serverless. `$session_id` hashes the conversation ID a recognized client names in a tool call's `_meta` (Claude `com.anthropic/session`, ChatGPT `openai/session`, Codex `sessionId`, VS Code `vscode.conversationId`, Cursor `gen_ai.conversation.id`, OpenCode `ai.opencode/sessionID`; nil UUIDs ignored), else uses the legacy transport session (`session: true`, or a stateless base64url `Mcp-Session-Id` token `posthog()` mints on 2025 `initialize` to carry the session ID, client info and protocol version across replicas), else generates one per request; `$mcp_session_source` records `client_metadata`, `transport` or `generated`. When the endpoint vouches for the token's `sub` (`accounts()`, `betterAuth()`, `clerk()`, `workos()`, or `oauth: { subjectIsUserId: true }`), each operation carries `caller: { id, type: 'user' }`; service tokens, API keys, `accounts()` app tokens and tokens whose `sub` is their `client_id` or `azp` give `type: 'service'`; a subject shaped like an email is never used. evlog records a user as `userId` (the field `evlog/better-auth` and evlog's PostHog drain read) and a service as `mcp.caller`, and no longer records `mcp.auth.subject`; PostHog uses the user ID as distinct ID with no `$set`, and leaves services and everyone else anonymous. `identify` replaces that default. `clerkAnalytics()` from `@nuxtjs/mcp-toolkit/clerk` sends `tool_call`, `resource_read`, `prompt_get`, `client_initialized`, `list_request` and `auth_failure` events to Clerk's MCP analytics with `CLERK_SECRET_KEY` (or `secretKey`), batched across requests that end together (sent when no request is in flight, at 100 events, or after one second) and kept alive through `event.waitUntil`; callers the `clerk()` adapter verified carry their Clerk user, OAuth client, token and organization IDs (`identity: false` drops them), feedback reports are stored on the Clerk instance (`feedback: false` stops it, `praise` is skipped; `feedback({ send: clerkFeedback() })` stores them without analytics, and a report is never stored twice), and arguments, results, URIs and error messages are never sent. A `403` from Clerk means MCP analytics is off for the instance; the observer warns once and pauses. Each operation's `traceId` (its span's trace, else the client's `_meta.traceparent`) is recorded as evlog `traceId`, PostHog `$trace_id` and the feedback report's `traceId`, so one ID finds a call in every destination. See [observability](https://mcp-toolkit.nuxt.dev/1.x/observability/overview).

## Replace retired hooks

| Removed hook | Replacement |
| --- | --- |
| `mcp:definitions:paths` | Ordered roots and Nuxt layer overlays |
| `mcp:config:resolved` | Explicit endpoint configuration and current-request authorization |
| `mcp:server:created` | Definition composition and installed engine extension plugins |

The new runtime has no SDK server to mutate. Keep protocol behavior in the shared engine and application business logic in services. See [observability](https://mcp-toolkit.nuxt.dev/1.x/observability/overview), [custom roots](https://mcp-toolkit.nuxt.dev/1.x/servers/directories-layers), and [endpoint composition](https://mcp-toolkit.nuxt.dev/1.x/servers/composition).
