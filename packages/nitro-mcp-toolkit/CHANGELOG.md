# nitro-mcp-toolkit

## 1.0.0

### Major Changes

- [#576](https://github.com/nuxt-modules/mcp-toolkit/pull/576) [`702042b`](https://github.com/nuxt-modules/mcp-toolkit/commit/702042b22132b5daeaf766f30d5d6043051a652f) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Release 1.0 on the `latest` dist-tag. A plain install, such as `pnpm add @nuxtjs/mcp-toolkit`, now selects 1.x; the notes of every 1.0 beta below describe what changed since 0.x, and the [migration guide](https://mcp-toolkit.nuxt.dev/1.x/getting-started/migration) covers the upgrade. 0.x stays available under the `0x` dist-tag (`pnpm add @nuxtjs/mcp-toolkit@0x`) and receives fixes from the `v0` branch.

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Keep file-discovered endpoints when authentication needs runtime configuration. Set `auth` to a server-only file default-exporting `defineMcpAuth()` options; callbacks read private credentials at request time instead of embedding them in generated configuration. Missing files and invalid exports refuse access.

  Nitro 2 consumers now tree-shake the toolkit's own MCP engine, H3 v2 and JWT dependencies while preserving the host's H3 v1 runtime. When neither the endpoint nor the application uses OAuth/JWT helpers, deployment output omits `jose`; configured OAuth continues to verify JWT access tokens.

  Infer literal and enum output fields in `defineMcpTool()` callbacks without return-type annotations or `satisfies`. Typed output remains validated, including array fields and explicit protocol results.

- [#422](https://github.com/nuxt-modules/mcp-toolkit/pull/422) [`099e070`](https://github.com/nuxt-modules/mcp-toolkit/commit/099e070cf179c9afc3447ebf9490beaff00eeb18) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Public types no longer follow the protocol engine's shapes. `McpRequestContext`, `McpAuthOptions`, `McpAuthCredentials`, `McpOriginOptions`, `McpSessionOptions` and `McpLimitsOptions` are now the toolkit's own interfaces, with the same fields as before, and `McpLogLevel` types the request's log level.

  Definitions returned by `defineMcpTool`, `defineMcpResource` and `defineMcpPrompt` no longer have a `build` method. Spreading a definition still works.

  `McpOAuth` no longer exposes `resource`, `resourceMetadataUrl`, `metadata` or `challengeScope`. Serve the metadata document with `oauth.metadataHandler(event)`, which now also accepts a Nitro 2 event, and read the challenge URL from `oauth.auth.resourceMetadataUrl`.

  Extension plugins (`McpExtensionPlugin`, `defineMcpPlugins`, `<dir>/plugins.ts` and the `{ extensionPlugins }` argument) are now documented as experimental. They expose the engine's plugin contract and may change in any release.

- [#442](https://github.com/nuxt-modules/mcp-toolkit/pull/442) [`1a6d688`](https://github.com/nuxt-modules/mcp-toolkit/commit/1a6d6887112ee0e2ba13f46bb191f00d95d38fde) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Observe every MCP request, definition call and authentication decision, the same way on the h3-mcp and SDK engines. Pass `observers` to `createMcpHandler` or `defineMcpServer`, or listen to the new Nitro hooks `mcp:request`, `mcp:request:end`, `mcp:operation`, `mcp:operation:end` and `mcp:auth` next to `mcp:tool:called`. Each operation ends with an outcome (`success`, `tool_error`, `error`, `refused`, `cancelled` or `input_required`), its duration, and the error the handler actually threw.

  Two observers ship as subpaths with optional peer dependencies:

  - `nitro-mcp-toolkit/evlog` and `@nuxtjs/mcp-toolkit/evlog` (evlog 2.38 or later) put MCP fields on evlog's wide event, so `useLogger(event)` in a tool writes to the same event. In Nuxt it turns on when `evlog/nuxt` is installed (`mcp: { evlog: false }` opts out); in Nitro, use `mcp({ evlog: true })`.
  - `nitro-mcp-toolkit/otel` and `@nuxtjs/mcp-toolkit/otel` record OpenTelemetry spans named after the MCP semantic conventions and continue the client's trace.

  Breaking: the `onToolCall` handler option is removed. Use `observers`, or the `mcp:operation:end` hook. An error a hook listener or observer throws is now logged and no longer reaches the client.

- [#399](https://github.com/nuxt-modules/mcp-toolkit/pull/399) [`3754233`](https://github.com/nuxt-modules/mcp-toolkit/commit/375423358d8e84b9a5a6135d961d0a4e94ef6219) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add Nitro 2 support through `nitro-mcp-toolkit/module/nitro2`, sharing the definition API and engine with Nitro 3. The adapter preserves middleware context, headers, request bodies, notifications, and disconnect cancellation. Requires Nitro 2.13.4+ and Node 20.19+.

  H3 v2 is now an internal dependency rather than a peer, so Nitro 2 applications can retain H3 v1. The Nitro 3 module entrypoint remains `nitro-mcp-toolkit/module`.

  Move the toolkit's request notifier to `event.context.mcp.notifier` to preserve the engine's callable `notify` function and fix progress/logging. Replace calls such as `event.context.mcp.notify.toolsChanged()` with `event.context.mcp.notifier.toolsChanged()`. `handler.notify` is unchanged.

  This is the Nitro transport step of the staged 1.0 migration. Beta publishing follows the reviewed version PR on `v1`.

- [#421](https://github.com/nuxt-modules/mcp-toolkit/pull/421) [`55573f5`](https://github.com/nuxt-modules/mcp-toolkit/commit/55573f5d30440da9f810122b6cf8430aab6b1974) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth endpoints send the challenges the MCP authorization specification describes. The `401` challenge names `scopesSupported` in its `scope` parameter, and a call refused for a missing scope on the modern revision returns HTTP `403` with `WWW-Authenticate: Bearer error="insufficient_scope"`, the scopes needed and `resource_metadata`, so clients can request more access.

  `createMcpOAuth` accepts `serviceTokens`: static bearer tokens for callers that cannot sign in, such as agents or scheduled jobs. Each token is read at request time and sets fixed claims, so `scopes` and `authorize` apply to it.

- [#513](https://github.com/nuxt-modules/mcp-toolkit/pull/513) [`df4fe37`](https://github.com/nuxt-modules/mcp-toolkit/commit/df4fe3772c1c7ad162e3901960ff0f38eea53787) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth `resource` is now optional under `mcp()` and in a server's `index.ts`: it defaults to the endpoint's route on the site's public origin. The origin comes from `NUXT_PUBLIC_SITE_URL`, `NUXT_SITE_URL` or `NITRO_PUBLIC_SITE_URL`, then on Vercel from `VERCEL_PROJECT_PRODUCTION_URL` in production and `VERCEL_BRANCH_URL` in previews, then `http://localhost:$PORT` in development. It is never read from the request's `Host` header. With none of these, the server refuses to start with `mcp.UNKNOWN_SITE_ORIGIN`. A path in `resource`, `issuer` or `jwt.jwks`, such as `'/mcp'`, resolves on the same origin. `createMcpHandler` still requires `resource`.

  ```ts
  export default defineMcpServer({
    oauth: { issuer: 'https://auth.example.com' },
  })
  ```

  The provider adapters no longer require `resource`, and `betterAuth()` takes no arguments for a Better Auth instance on the same site: the issuer defaults to the site origin and the key set to `/api/auth/jwks`. `issuer`, `basePath` and `jwks` override them.

  ```ts
  export default defineMcpServer({ oauth: betterAuth() })
  ```

  Breaking: `betterAuth()` now returns JWT options checked by the toolkit's own verifier (`at+jwt`, `exp`, `sub`, `azp`, audience, no `cnf`) instead of a `verify` callback that called `better-auth`, so `better-auth` is no longer a peer dependency. Its `issuer` and `jwks` are now optional. Any JWT whose `azp` claim is present but empty or not a string is refused.

- [#518](https://github.com/nuxt-modules/mcp-toolkit/pull/518) [`36ec326`](https://github.com/nuxt-modules/mcp-toolkit/commit/36ec326e2b3f679e44ec4ffdb27e3fc48032d071) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A handler's `oauth.metadata` is the protected-resource document it serves, with the resolved `resource`, the issuers in `authorization_servers` and the advertised `scopes_supported`. An authorization server in the same app, such as Better Auth, can read those values instead of computing them again:

  ```ts
  import { mcpAdmin } from 'nitro-mcp-toolkit/servers'

  const {
    resource,
    authorization_servers: [issuer],
    scopes_supported,
  } = mcpAdmin.oauth!.metadata
  ```

  Breaking: the fields of `McpProtectedResourceMetadata` are now `readonly`, and the document is frozen.

- [#519](https://github.com/nuxt-modules/mcp-toolkit/pull/519) [`107523c`](https://github.com/nuxt-modules/mcp-toolkit/commit/107523c0b5781281c5c54456a8dad09be01b4b7e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `betterAuth()` no longer advertises `offline_access` in the protected-resource metadata and the `401` challenge. The MCP specification says resource servers SHOULD NOT advertise it, because refresh tokens aren't a resource requirement; clients request it when the authorization server's metadata lists it. List `offline_access` in Better Auth's OAuth provider `scopes` so it keeps issuing refresh tokens:

  ```ts
  const { resource, scopes_supported = [] } = mcpAdmin.oauth!.metadata

  mcp({ resource, scopes: ['offline_access', ...scopes_supported] })
  ```

  Pass `extraScopes: ['offline_access']` to `betterAuth()` to keep the previous behavior.

- [#506](https://github.com/nuxt-modules/mcp-toolkit/pull/506) [`987085e`](https://github.com/nuxt-modules/mcp-toolkit/commit/987085e250c95ff35f1c1b3223d4c7d4bea6efc3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth takes plain options everywhere. `defineMcpServer({ oauth })`, `createMcpHandler({ oauth })` and `mcp({ oauth })` accept `{ resource, issuer }` directly, and the provider adapters (`betterAuth`, `clerk`, `okta`, `workos`) return those options instead of a prepared server. Pass `serviceTokens` to an adapter instead of spreading it into `createMcpOAuth()`. `createMcpOAuth` remains for code that needs the server before a handler exists.

  ```ts
  export default defineMcpServer({
    oauth: { resource: 'https://example.com/mcp', issuer: 'https://auth.example.com' },
  })
  ```

  JWT verification and `jose` now ship as a separate chunk that loads on the first token a server verifies, so a server without OAuth never loads them.

  Breaking renames:

  - `authorizationServers`, `authorizationServer` and `jwt.issuer` are replaced by one `issuer` (a string, or an array when several issuers sign tokens). The first issuer is advertised to older clients through `/.well-known/oauth-authorization-server`.
  - `scopesSupported` is removed. The endpoint advertises every scope its tools, resources and prompts declare, in the protected-resource metadata and the `401` challenge. `extraScopes` adds to that list, and `scopes` replaces it. `betterAuth()` adds `offline_access` and `clerk()` adds `openid`, `profile` and `email` by default.

  A handler's `oauth.scopes` maps each advertised or declared scope to the names of the definitions that require it, so a consent page can show what a scope unlocks without a hand-kept list.

  A handler created with `oauth` types `handler.oauth` as present, and `authorizationServerHandler` always exists, answering `404` when there is nothing to proxy, so a composed route mounts `handler.oauth.metadataHandler` without non-null assertions.

  `jwt.jwks` is now optional: without it, the key set is read from the `jwks_uri` in the issuer's RFC 8414 metadata, falling back to OpenID discovery, and the metadata must name the same issuer. JWT verification is the default unless only `verify` is set. Module options refuse `verify` and `serviceTokens`, which run at request time; configure them in the server's `index.ts`.

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configure each discovered endpoint from an optional `index.ts` beside its tools, resources and prompts. Default-export `defineMcpServer({ name, instructions, auth })` to keep metadata and runtime authentication out of framework configuration. Module options retain routing, directory selection and OAuth metadata; the index overrides other defaults. The first root containing an index wins across layers. Ambiguous files, invalid exports and conflicting authentication refuse requests. New and removed indexes trigger development rebuilds. Nuxt installation links and `llms.txt` use the discovered public server metadata.

- [#415](https://github.com/nuxt-modules/mcp-toolkit/pull/415) [`7bba801`](https://github.com/nuxt-modules/mcp-toolkit/commit/7bba80159c599f388b413c981a509532ba46ff46) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configure OAuth and request-time access policies in `server/mcp/index.ts`. Provider adapters prepare authentication and the module serves protected-resource discovery automatically.

  Add a Better Auth JWT access-token adapter and a Clerk backend-client integration for JWT and opaque OAuth tokens. Nuxt exposes the provider adapters through `@nuxtjs/mcp-toolkit/oauth/*`. Proof-bound tokens are rejected by the bearer-only verifier.

- [#402](https://github.com/nuxt-modules/mcp-toolkit/pull/402) [`0e06149`](https://github.com/nuxt-modules/mcp-toolkit/commit/0e06149a4ca2d1a3964c73d4ef5cbf51667c0e95) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add framework integration APIs for the 1.0 beta. Overlay definition directories with `dir: ['server/mcp', 'layers/base/server/mcp']`, where the first matching relative file wins. Import generated definitions and plugin arrays through `include.tools`, `include.resources`, `include.prompts`, and `include.plugins`.

  Tools, resources, templates, and prompts preserve custom `_meta` for client extensions. Framework adapters can pass request context by reference with `handler.fetch(request, context)`. Module options also expose serializable `session`, `logging`, and request `limits`. Errors thrown with H3 v1 or v2, including Nuxt's `createError`, keep their status and `data` in tool results. Other errors, such as failed `$fetch` calls, report only their message, so an upstream response body never reaches the client.

- [#420](https://github.com/nuxt-modules/mcp-toolkit/pull/420) [`7304fcf`](https://github.com/nuxt-modules/mcp-toolkit/commit/7304fcf61b83179dbc0367c4893e274b4e148ce9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The public API no longer re-exports engine types under h3-mcp's names. Import the toolkit's names instead: `McpAuthOptions`, `McpAuthCredentials`, `McpAuthScheme`, `McpCacheHints`, `McpEra`, `McpExtensionPlugin`, `McpOriginOptions` and `McpHandlerSetup` replace `AuthOptions`, `AuthCredentials`, `AuthScheme`, `CacheHints`, `Era`, `ExtensionPlugin`, `OriginOptions` and `PluginOptions`. `McpRequestContext` types `event.context.mcp`, and `McpSessionOptions` and `McpLimitsOptions` type the `session` and `limits` options. MCP spec types such as `CallToolResult` and `Icon` are unchanged.

  `McpHandlerOptions` now lists its options explicitly instead of accepting every h3-mcp handler option. The engine callbacks `onListen`, `onStream`, `onCancelled`, `onProgress`, `onLogLevelSet`, `onSubscribe` and `onUnsubscribe`, and the `cache`, `extensions`, `subscriptions` and `echoServerInfo` options, are no longer accepted. Use `handler.notify` to push list-changed and resource-updated events.

- [#398](https://github.com/nuxt-modules/mcp-toolkit/pull/398) [`4e1952d`](https://github.com/nuxt-modules/mcp-toolkit/commit/4e1952de48b97098d0b00419180df4f7790939bf) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Start the 1.0 beta release track for both toolkits. Install `@nuxtjs/mcp-toolkit@beta` or `nitro-mcp-toolkit@beta` to test reviewed 1.0 changes; stable 0.x releases remain on `latest`.

- [#454](https://github.com/nuxt-modules/mcp-toolkit/pull/454) [`1ea1c53`](https://github.com/nuxt-modules/mcp-toolkit/commit/1ea1c5354f789eb17403ab24fa46a7745cc6605c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Trace MCP servers with no setup. Every endpoint now writes one OpenTelemetry server span per MCP message, such as `tools/call refund` or `tools/list`, to the tracer provider your app registers, and records nothing when there is none. Spans join the request's trace, link the client's `traceparent` from `_meta`, and carry the attributes Vercel's MCP observability groups by: outcome, client name, route, and authentication outcome. Raw user agents and requests refused by authentication are never recorded.

  Deploying to Vercel needs no code: on the `vercel` preset, the module registers `@vercel/otel` at startup unless your app already registered a provider. Add a sampling rule for your MCP route under **Settings > Tracing** in the Vercel project. `registerVercelOTel()` from `nitro-mcp-toolkit/vercel` and `@nuxtjs/mcp-toolkit/vercel` registers it by hand.

  Configure spans with the `tracing` option: `{ route, captureArguments, captureResult }` records more, and `false` turns them off.

  Breaking: `otel()` is no longer an observer. Pass its result as `tracing` instead of in `observers`. `@opentelemetry/api` is now a dependency instead of an optional peer.

### Minor Changes

- [#574](https://github.com/nuxt-modules/mcp-toolkit/pull/574) [`65c2b71`](https://github.com/nuxt-modules/mcp-toolkit/commit/65c2b71fb800b337354dc06e365c64614a95eacd) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Make `@vercel/otel` and the OpenTelemetry SDK packages optional peer dependencies instead of dependencies. They made up about 27 MB of a 32 MB install. MCP spans still reach Vercel's tracing and MCP observability without them. To export spans your app creates itself as well, install `@vercel/otel`; npm, pnpm and Bun install the OpenTelemetry packages it needs with it:

  ```bash
  pnpm add @vercel/otel
  ```

- [#579](https://github.com/nuxt-modules/mcp-toolkit/pull/579) [`afc1605`](https://github.com/nuxt-modules/mcp-toolkit/commit/afc1605202329b41bf02f20943165cda3e784e0b) Thanks [@HugoRCD](https://github.com/HugoRCD)! - On Vercel, MCP spans now reach Vercel's tracing and MCP observability with nothing to install. When the app registered no tracer provider, the toolkit hands each span to Vercel's request telemetry as OTLP JSON, under the request's own trace. A registered provider, including `@vercel/otel`, still takes precedence.

- [#446](https://github.com/nuxt-modules/mcp-toolkit/pull/446) [`96931ea`](https://github.com/nuxt-modules/mcp-toolkit/commit/96931ea9aa09903619f271ba9c15066718a656e8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add agent feedback. Set `feedback: true` on a server to give agents a `send-feedback` tool for reporting a capability no tool provides, a broken or confusing tool, or something that worked well. Unexpected tool errors point agents at it. Each report is logged and passed to the new `mcp:feedback` Nitro hook and to observers' `feedback` hook, with the server, client, OAuth subject, session and trace ID added.

  Send reports to a webhook with `feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } }`; the URL and headers are read from the environment when a report arrives. For one server or `createMcpHandler`, `feedback()` from `nitro-mcp-toolkit/feedback` (`@nuxtjs/mcp-toolkit/feedback`) also takes your own `send` destinations, and `sentry(Sentry)` sends reports to Sentry User Feedback through your app's Sentry SDK. Free text is scrubbed of tokens and emails, and a loop guard accepts at most 60 reports per minute per server instance.

- [#504](https://github.com/nuxt-modules/mcp-toolkit/pull/504) [`f09eb39`](https://github.com/nuxt-modules/mcp-toolkit/commit/f09eb397ea7f3025a18414735c628fd7206da803) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add agent intent. Set `intent: true` on a server (`mcp: { intent: true }` in Nuxt, `mcp({ intent: true })` on Nitro, or on `defineMcpServer` and `createMcpHandler`) and every tool advertises an optional `context` argument asking the agent why it is calling the tool. The argument is removed before the tool's input schema validates the call, so strict schemas keep accepting it and handlers never see it, on both engines. Observers receive the text as `operation.intent`, scrubbed of credentials and personal data and cut to 2048 characters; evlog records it as `mcp.tool.intent` on the wide event and OpenTelemetry spans as the `mcp.tool.intent` attribute. `intent: { description }` changes what agents read. Tools that declare their own `context` argument, or whose input schema is a union or `$ref`, are skipped with a warning.

  Observers also receive each definition's `description`. Feedback reports are now scrubbed of credential values, URL credentials, phone numbers, IPv4 addresses, card numbers and US Social Security numbers, in addition to tokens and emails.

- [#542](https://github.com/nuxt-modules/mcp-toolkit/pull/542) [`7f1d76f`](https://github.com/nuxt-modules/mcp-toolkit/commit/7f1d76f16c3aa5c998d6a652ac9a144bbae9f187) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `betterAuth()` now defaults `issuer` to Better Auth's base path on the site origin, such as `https://example.com/api/auth`. That is the `iss` Better Auth's OAuth provider writes unless its JWT plugin sets `jwt.issuer`. The old default, the bare origin, advertised the wrong authorization server and refused every token. Apps that set `jwt.issuer` to the origin in Better Auth must now pass the same value:

  ```ts
  export default defineMcpServer({ oauth: betterAuth({ issuer: '/' }) })
  ```

  Generated server code imports `nitro-mcp-toolkit` by name. A Nuxt app installed with pnpm without hoisting only has the toolkit as an indirect dependency, so every route answered `500 Cannot find package 'nitro-mcp-toolkit'`. The modules now resolve it from their own install on Nitro 2 and Nitro 3.

  A route file under `server/routes/.well-known/oauth-authorization-server/`, such as the path-inserted `api/auth.get.ts`, no longer turns off the toolkit's root `/.well-known/oauth-authorization-server` route. Only an `index` file there replaces it.

  In development, the first request for the protected-resource metadata reads the issuer's authorization-server metadata once and warns when clients cannot find it, when it names another issuer, or when it offers refresh tokens without the `offline_access` scope.

- [#470](https://github.com/nuxt-modules/mcp-toolkit/pull/470) [`cc56898`](https://github.com/nuxt-modules/mcp-toolkit/commit/cc5689878841219f82a9471f4865a45be6f32e5d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Name more MCP clients on `vercel.rpc.client.name`, matching Vercel's `mcp-handler`. OpenCode, Perplexity, Devin and omp join the client vocabulary, and `http-library` is replaced by the SDK or runtime that made the request (`ai-sdk`, `node`, `python`, `go`, `bun`, `deno`, `zig`, `curl` or `java`).

- [#490](https://github.com/nuxt-modules/mcp-toolkit/pull/490) [`bc471a6`](https://github.com/nuxt-modules/mcp-toolkit/commit/bc471a64df76cde11ce0223fdca30bc4e71428f3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configuration errors now carry a stable id. Each message ends with a `Fix:` line and a link to its section of the errors reference, and the error has `id`, `fix` and `link` properties. Errors that were `TypeError` or `RangeError` are now plain `Error`s.

- [#493](https://github.com/nuxt-modules/mcp-toolkit/pull/493) [`2cb04c1`](https://github.com/nuxt-modules/mcp-toolkit/commit/2cb04c1eb20876c8efbb12e60fed08c4b38a5911) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Engines now declare the options they cannot serve in `supports` (`plugins`, `sessions`, `legacyOnly`), and `createMcpHandler` refuses those options with `mcp.UNSUPPORTED_BY_ENGINE` before the engine is created. A custom engine built with `defineMcpEngine` gets the same check by setting a feature to `false`; leaving it out keeps it supported. The error message now names the engine and every refused option, such as `The sdk engine does not support legacy sessions.` The new `McpEngineSupport` type describes the field.

- [#458](https://github.com/nuxt-modules/mcp-toolkit/pull/458) [`62c1e29`](https://github.com/nuxt-modules/mcp-toolkit/commit/62c1e2934f6b26d911295fa2c71fea7eea61eb65) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The h3-mcp and SDK engines now answer unknown tools, resources and prompts, and tool results that break their `outputSchema`, with the same error and HTTP status.

  A result that breaks a tool's `outputSchema` is now checked by the toolkit before either engine sees it. It answers `-32603` (HTTP `500` on the modern revision), the error id `mcp.OUTPUT_SCHEMA_MISMATCH`, and a message listing each failing field. Observers report it as an `error` instead of a `success`. Previously h3-mcp answered `-32602` and the SDK engine `-32603`.

  On the SDK engine, an unknown tool, resource or prompt now answers like h3-mcp: `Tool not found`, `Resource not found` with the `uri` in `data`, or `Prompt not found`, with HTTP `400` on the modern revision. A resource or prompt that fails internally answers HTTP `500`.

  A resource that throws a 4xx error answers `-32002` to 2025-era clients, as that revision asks, and `-32602` to `2026-07-28` clients.

- [#439](https://github.com/nuxt-modules/mcp-toolkit/pull/439) [`6d387b2`](https://github.com/nuxt-modules/mcp-toolkit/commit/6d387b221cd747f6bae87bbe1bfc7a4b2b8318a8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Choose the protocol engine an endpoint runs on. h3-mcp stays the default; an experimental engine on the official MCP TypeScript SDK is available from `nitro-mcp-toolkit/engines/sdk` and needs `@modelcontextprotocol/server` installed.

  ```ts
  import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'

  export default createMcpHandler({ tools })
  ```

  File-discovered endpoints take `engine: 'sdk'` in `mcp()` options, or in the Nuxt `mcp` config. Either way the app bundles only the SDK, not h3-mcp's handler. Definitions, authentication, OAuth, scopes, `X-MCP-Tools`, `handler.notify` and the multi-round-trip helpers behave the same on both engines. The SDK engine refuses legacy sessions, `era: 'legacy'` and extension plugins when the handler is created. It acknowledges a batched cancellation that h3-mcp answers with HTTP 400: the SDK serves every request on its own instance, so a cancellation never reaches another caller's request.

  Plugins belong to the engine they were written for: with `{ engine, plugins }` on the root `createMcpHandler` they are typed by that engine, and `{ extensionPlugins }` keeps installing h3-mcp plugins. A `plugins.ts` file on an SDK endpoint fails the build. `defineMcpEngine` and the `McpEngine` and `McpCatalog*` types let a third-party engine serve the same catalog; they are experimental.

- [#560](https://github.com/nuxt-modules/mcp-toolkit/pull/560) [`a1f1673`](https://github.com/nuxt-modules/mcp-toolkit/commit/a1f167313ee3e530c776ac7f086eabfb8822933f) Thanks [@HugoRCD](https://github.com/HugoRCD)! - MCP Events webhook delivery now knows who each delivery is for, and subscriptions can live in the application's own table.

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

- [#481](https://github.com/nuxt-modules/mcp-toolkit/pull/481) [`7f294ef`](https://github.com/nuxt-modules/mcp-toolkit/commit/7f294efa2bf8b3cd5c93dc2fbef08eaf2fa47a47) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Define the toolkit's own errors with an evlog error catalog. The `mcp.*` errors documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors keep their JSON-RPC codes, HTTP statuses, messages and `data`. In an app that uses evlog 2.39 or later, they register next to the app's own catalogs: `findErrorDefinition('mcp.INSUFFICIENT_SCOPE')` and `listErrorDefinitions()` from `evlog/catalog` return them. evlog stays an optional peer dependency; the catalog code the toolkit needs is bundled.

- [#509](https://github.com/nuxt-modules/mcp-toolkit/pull/509) [`f899373`](https://github.com/nuxt-modules/mcp-toolkit/commit/f899373fc59cc9252b53b14aeb3763c6a505875d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The endpoint's extensions file is now `<dir>/extensions.ts`, and its helper `defineMcpExtensions`, matching the MCP specification's name for protocol extensions:

  ```ts
  // server/mcp/extensions.ts
  import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

  export default defineMcpExtensions([mcpTasks({ max: 100 })])
  ```

  `plugins.ts` and `defineMcpPlugins` keep working; `defineMcpPlugins` is deprecated. A directory with both an `extensions.ts` and a `plugins.ts` fails the build with `mcp.DUPLICATE_SERVER_FILE`.

- [#455](https://github.com/nuxt-modules/mcp-toolkit/pull/455) [`ecdebac`](https://github.com/nuxt-modules/mcp-toolkit/commit/ecdebac6ff3aade188c2a82748717bf6ddcef368) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `handler.server` exposes what an endpoint advertises to clients: `name`, `version`, and `title`, `description`, `icons` and `websiteUrl` when set, after defaults and the server file are applied. Read it from any handler, including one imported from `nitro-mcp-toolkit/servers`:

  ```ts
  import { mcp } from 'nitro-mcp-toolkit/servers'

  export default defineHandler(() => mcp.server.name)
  ```

  `mcp()` returns its `handlerId` alongside the Nitro module, and no longer generates the internal `#mcp-config:<route>` module. In `@nuxtjs/mcp-toolkit`, the `llms.txt` section now lists every configured server instead of only the default one, and each server's documentation link is titled after the server.

- [#476](https://github.com/nuxt-modules/mcp-toolkit/pull/476) [`06db475`](https://github.com/nuxt-modules/mcp-toolkit/commit/06db4756cd00ee20c52add36f40548528d1e9fda) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A new experimental `discovery` option lets MCP clients find your servers from your domain. Each server that sets it gets an MCP Server Card (SEP-2127) at `<route>/server-card` and is listed in an AI Catalog at `/.well-known/ai-catalog.json`. In Nuxt, set it once at the top level and opt a server out with `discovery: false`:

  ```ts
  export default defineNuxtConfig({
    mcp: {
      discovery: true,
      servers: { default: {}, admin: { discovery: false } },
    },
  })
  ```

  The card holds the server's identity and URL, derived from its `name`, `version`, `title`, `description`, `icons` and `websiteUrl` and from the request's host. It never lists tools, resources or prompts. With `nitro-mcp-toolkit`, pass `discovery: true` to each `mcp()`, or serve the documents yourself with `mcpServerCardHandler` and `mcpAiCatalogHandler` from `nitro-mcp-toolkit/install`.

- [#499](https://github.com/nuxt-modules/mcp-toolkit/pull/499) [`6225683`](https://github.com/nuxt-modules/mcp-toolkit/commit/622568386c4f94f32d6ee2ba1352bcf01f2d53b6) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add experimental MCP Events (SEP-3415) with webhook and poll delivery, on both the h3-mcp and SDK engines. Define an event type with `defineMcpEvent({ name, inputSchema, payloadSchema, authorize, scopes, match, check })` in `server/mcp/events/`, or pass it to `createMcpHandler({ events })`; event types always state their `name`.

  With `eventsOptions: { webhook: true }`, clients subscribe with `events/subscribe` and a callback URL, and `definition.emit({ eventId, data })` sends a signed Standard Webhooks POST to every subscriber whose arguments `match`. The toolkit requires an authenticated caller, verifies the callback with a challenge, and stores subscriptions with a TTL (in memory, or any unstorage mount through `webhook.storage`). A failed delivery is kept and retried 1, 4 and 10 minutes later by `handler.retryEvents()`, which the module runs from a Nitro scheduled task every minute; `webhook.retryCron` changes the schedule or turns it off. Give an event type a `check` function to also serve `events/poll`, and to let webhook subscribers replay from a cursor: pass `emit({ eventId, cursor, data })` the position after each occurrence, and each delivery carries a cursor that never passes an undelivered occurrence.

  Subscriptions that no longer hold receive a signed `terminated` envelope and are deleted: `retryEvents()` ends those to removed event types or incompatibly changed schemas, and `definition.terminate({ principal, match })` ends a principal's subscriptions when access is revoked.

  `eventsOptions.chatgpt`, on by default, speaks the draft dialect ChatGPT reads: a top-level `capabilities.events`, `webhook-id` equal to the `eventId`, and the draft's error codes, `-32011` to `-32015`. Subscribers' webhook secrets are redacted from the observers' `message` hook. Polls reach observers, hooks and tracing as operations with `kind: 'event'`; webhook deliveries reach the observer's `delivery` callback and the `mcp:event:delivery` hook.

- [#520](https://github.com/nuxt-modules/mcp-toolkit/pull/520) [`7346749`](https://github.com/nuxt-modules/mcp-toolkit/commit/734674929a4bbc4eb0b38c01888379e454f8a791) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Record which model made each tool call. With `model: true` on `mcp()`, Nuxt's `mcp` options, `defineMcpServer` or `createMcpHandler`, every tool, the feedback tool included, advertises an optional `llm_model` argument that is removed before validation and never reaches the handler. Observers read `operation.model` as `{ name, source }`, and feedback reports carry `model`. A model the client sends in `_meta`, as Codex does, is read even without the option and wins over the argument. Blank values and `unknown` are dropped. evlog and the built-in spans record `mcp.client.model`, and the PostHog observer sends `$mcp_llm_model` and `$mcp_llm_model_source`, which fill PostHog's model views.

- [#462](https://github.com/nuxt-modules/mcp-toolkit/pull/462) [`d409ad9`](https://github.com/nuxt-modules/mcp-toolkit/commit/d409ad9f0408213c2f2364b45611d15f7b49b55d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `mcp()` now puts MCP fields on evlog's wide event whenever evlog's Nitro module is installed, as the Nuxt module already did. Module order does not matter. Set `evlog: false` to leave them out, or pass `{ arguments, result }` to capture more.

  ```ts
  import evlog from 'evlog/nitro/v3'
  import { defineConfig } from 'nitro'
  import mcp from 'nitro-mcp-toolkit/module'

  export default defineConfig({
    modules: [evlog(), mcp()],
  })
  ```

- [#469](https://github.com/nuxt-modules/mcp-toolkit/pull/469) [`7ad115a`](https://github.com/nuxt-modules/mcp-toolkit/commit/7ad115ae99a1e435fbb0924dc01f6569de569f2a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `mcp()` now skips static builds itself. On a static preset, or with `nuxt generate`, it logs `/mcp is not served: a static build has no server` and mounts neither the MCP route nor its OAuth metadata routes, so a static deploy no longer ships an endpoint that cannot run. Imports of `nitro-mcp-toolkit/servers` keep resolving.

  The Nuxt module relies on this check instead of its own. It also stops adding the endpoint to `llms.txt` and mounting install links for a static build.

- [#540](https://github.com/nuxt-modules/mcp-toolkit/pull/540) [`c97f751`](https://github.com/nuxt-modules/mcp-toolkit/commit/c97f7512de1e1c5884be23b26aa7b0adc634e2ae) Thanks [@async](https://github.com/async)! - Add `accounts()` (`nitro-mcp-toolkit/oauth/accounts`, re-exported as `@nuxtjs/mcp-toolkit/oauth/accounts`) to sign MCP clients in with the app's own users.

  The endpoint becomes a small OAuth 2.1 authorization server: RFC 8414 metadata, client ID metadata documents, dynamic registration, PKCE S256, a consent page per client, and access tokens bound to the endpoint's URL. It reads the signed-in user from the app's session and sends signed-out users to its login page, so any provider the app already signs in with, such as GitHub through `nuxt-auth-utils` or Better Auth, works here too. It keeps no storage: everything it issues is encrypted under a key that the Nuxt module derives from `appSecret` (`NUXT_APP_SECRET`), so it needs no new environment variable. With bare Nitro, pass `secret` or set `NITRO_MCP_OAUTH_SECRET`; `secret` may also be a function that returns it on first use. The scopes a client can receive are the ones definitions declare, and `authorize` applies to these tokens as to any other.

  ```ts
  import { defineMcpServer } from 'nitro-mcp-toolkit'
  import { accounts } from 'nitro-mcp-toolkit/oauth/accounts'

  // server/mcp/index.ts
  export default defineMcpServer({
    oauth: accounts({
      login: '/login',
   (event) => (await getUserSession(event)).user, // any session, with a `sub`
      consent: '/oauth/consent', // optional: your own consent page
    }),
  })
  ```

  Without `consent`, the endpoint serves a plain built-in consent page. With it, the browser goes to the app's page, which reads an `McpConsentRequest` from `<route>/oauth/consent?request=<id>` and posts the decision back as a form. `mcp()` mounts the authorization server under the endpoint's route (`/mcp/oauth/*`), with its RFC 8414 document at `/.well-known/oauth-authorization-server/mcp`. Each endpoint is its own issuer, so tokens, codes and registered clients never carry over between endpoints. Clients whose metadata document declares `token_endpoint_auth_method: private_key_jwt`, such as agents connected through Vercel Connect, sign every token request with a key from their `jwks` or `jwks_uri`. A grant lasts 30 days from the client's last refresh. Consent is remembered per account, client and scope, so a client asking for more scopes sees the consent page again, and tokens carry only the scopes granted, never scope claims from the session. Pass `fetch` to fetch metadata documents and `jwks_uri` through a client that resolves and pins public addresses. `McpOAuth` gains an optional `routesHandler` for composed routes that mount it themselves.

- [#561](https://github.com/nuxt-modules/mcp-toolkit/pull/561) [`98cd867`](https://github.com/nuxt-modules/mcp-toolkit/commit/98cd867032204ff30c2cdf156700a3ebb9de5668) Thanks [@HugoRCD](https://github.com/HugoRCD)! - An OAuth endpoint can serve some definitions without sign-in. Set `anonymous: true` next to `oauth`, and mark the tools, resources and prompts that work without an account with `public: true`:

  ```ts
  // server/mcp/index.ts
  export default defineMcpServer({ oauth: betterAuth(), anonymous: true })

  // server/mcp/tools/search-docs.ts
  export default defineMcpTool({ public: true, handler: ({ query }) => searchDocs(query) })
  ```

  A request without any credential is then served instead of answered with `401`. It can list every definition and call the public ones, where `event.context.oauth` is `undefined` and `authorize` does not run. A presented token that fails verification still gets `401 invalid_token`, so a client with an expired token refreshes it instead of losing access.

  A private tool called without a token, or without its scopes, does not run. It returns an `isError` result whose `_meta["mcp/www_authenticate"]` holds the sign-in challenge, and every tool advertises `_meta.securitySchemes` (`noauth` and `oauth2` for public tools, `oauth2` with its scopes for private ones). Together they make ChatGPT apps built with the OpenAI Apps SDK offer sign-in for that tool. A private resource or prompt answers `401` with the endpoint's challenge (`mcp.SIGN_IN_REQUIRED`, `-32001`), and an anonymous `resources/list` leaves out what private templates enumerate.

  `anonymous` without `oauth`, `public` on an endpoint without `anonymous`, and `public` together with `scopes` are configuration errors. `handler.definitions` reports `public: true` on public definitions.

- [#546](https://github.com/nuxt-modules/mcp-toolkit/pull/546) [`4fba276`](https://github.com/nuxt-modules/mcp-toolkit/commit/4fba27612641aa2c6783827fe695498e301cea1c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth servers accept API keys from the app's own store through `apiKeys`, next to signed-in users on the same endpoint. `verify` runs on every request and returns the key's claims, which land on `event.context.oauth` as a token's would, so `authorize`, `scopes` and handlers read people and keys the same way. Keys come in `x-api-key` (or `header`), and with `bearerPrefix` also as `Authorization: Bearer sk_…`. `createMcpOAuth`, `betterAuth()`, `clerk()`, `okta()`, `workos()` and `accounts()` all take it.

  ```ts
  export default defineMcpServer({
    oauth: betterAuth({
      apiKeys: {
        bearerPrefix: 'sk_',
        verify: async (key) => {
          const row = await findApiKey(key)
          return row && { sub: `key:${row.id}`, org_id: row.orgId, scope: row.scopes.join(' ') }
        },
      },
    }),
  })
  ```

  Plain `auth` gets the same identity without OAuth: `validate` may return claims instead of `true`, which land on `event.context.oauth`, and `authorize` now runs with `auth` as well as `oauth`. Static `tokens` name no caller, so `authorize` refuses them. The `mcp.AUTHORIZE_WITHOUT_OAUTH` error is renamed `mcp.AUTHORIZE_WITHOUT_AUTH` and raised only when the endpoint has neither.

  Requests refused before they reach a definition now answer a JSON-RPC error with a stable `data.code`, such as `unauthorized`, `expired`, `api_key_rejected` or `forbidden`, and a `fix`, instead of `{ "error": "Unauthorized" }`. The status and `WWW-Authenticate` challenge are unchanged. Throw `mcpRefusal({ status, code, message, fix, retryAfter })` from `verify`, `apiKeys.verify` or `authorize` to refuse with your own status and body, such as a `429` with `Retry-After`, and pass `onRefused` to `defineMcpServer` to rewrite refusals, for example to translate them.

- [#540](https://github.com/nuxt-modules/mcp-toolkit/pull/540) [`c97f751`](https://github.com/nuxt-modules/mcp-toolkit/commit/c97f7512de1e1c5884be23b26aa7b0adc634e2ae) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `authorize` can return the scopes a user may use instead of `true`. A call then needs its scopes in both the token and that list, so a demoted user loses a scope on their next request even with an unexpired token. `event.context.oauth.scope` holds only the scopes in both, and a scope `authorize` leaves out is refused without an `insufficient_scope` challenge, since signing in again can't grant it.

  ```ts
  export default defineMcpServer({
    oauth: accounts({ login: '/login', user }),
    authorize: async ({ sub }) => ((await isAdmin(sub)) ? ['read', 'admin'] : ['read']),
  })
  ```

  With `accounts()`, the consent page also shows and grants only those scopes. Such an endpoint logs a warning at startup when definitions declare scopes and `authorize` is missing, because every signed-in user can then receive every scope.

- [#473](https://github.com/nuxt-modules/mcp-toolkit/pull/473) [`59974d6`](https://github.com/nuxt-modules/mcp-toolkit/commit/59974d62b46298244ff45e7a11f0fd339fb6714e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Servers without a `name` or `version` now take them from the app's `package.json` at build time, on Nitro 2, Nitro 3 and Nuxt alike. The scope is dropped (`@acme/shop` is advertised as `shop`), and when an app serves several endpoints each adds its route without the `mcp` segments, so `/admin/mcp` or the Nuxt server `admin` becomes `shop-admin`. A missing or starter name (`nuxt-app`, `nitro-app`) falls back to `nitro-mcp-server`, which replaces Nuxt's former `nuxt-mcp-server` default; `createMcpHandler` keeps `nitro-mcp-server`. The name reaches clients, llms.txt and install links, so set `name` to advertise something else.

- [#453](https://github.com/nuxt-modules/mcp-toolkit/pull/453) [`29ad587`](https://github.com/nuxt-modules/mcp-toolkit/commit/29ad587df4bb5caa407cd3287ef26a11392efdcb) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `createMcpHandler` now serves Nitro 2 routes as well as Nitro 3 ones. The handler accepts an H3 v1 event directly, aborts the request when the client disconnects, and stops reading an event stream nobody listens to. A hand-written Nitro 2 route can `export default createMcpHandler({ tools })`, and a handler imported from `nitro-mcp-toolkit/servers` can be mounted as a Nitro 2 route.

  `@nuxtjs/mcp-toolkit/server` no longer wraps `createMcpHandler`: it re-exports the one from `nitro-mcp-toolkit`, so `McpHandler` is the same type in both packages. The handler keeps `fetch`, `oauth`, `definitions` and `notify`.

- [#456](https://github.com/nuxt-modules/mcp-toolkit/pull/456) [`fc57550`](https://github.com/nuxt-modules/mcp-toolkit/commit/fc575507aebc1f5add4bf0f22d25d77156fd73b9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `nitro-mcp-toolkit/install` exports `mcpInstallLink`, which builds the link that adds a server to Cursor or VS Code, and `mcpInstallBadge`, which renders the matching SVG badge. Neither mounts a route, so any Nitro app can serve them where it wants:

  ```ts
  import { mcpInstallLink } from 'nitro-mcp-toolkit/install'
  import { mcp } from 'nitro-mcp-toolkit/servers'

  const link = mcpInstallLink({
    client: 'vscode',
    name: mcp.server.name,
    url: 'https://example.com/mcp',
  })
  ```

  In `@nuxtjs/mcp-toolkit`, the `deeplink` and `badge.svg` routes are now off by default. Set `mcp: { install: true }` to serve them, and `<InstallButton>` needs them. They are now mounted for every server, as `<route>/deeplink` and `<route>/badge.svg`, and each deeplink uses its own server's name.

- [#482](https://github.com/nuxt-modules/mcp-toolkit/pull/482) [`2d28e43`](https://github.com/nuxt-modules/mcp-toolkit/commit/2d28e43f849bd9b5e4fc93e461d4ec8a28dd301c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The input helpers (`inputRequired`, `mcpElicit`, `mcpElicitUrl`, `getElicitedContent`, `getInputResponses`, `getMissingInputs`, `canRequestInput`, `getSupportedInputs`, `defineRequestState`) are now the toolkit's own, so they behave the same on every engine and an SDK-engine bundle carries no h3-mcp code. Their failures come from the error catalog: `mcp.INPUT_UNAVAILABLE`, `mcp.INVALID_INPUT_REQUEST`, `mcp.MISSING_CLIENT_CAPABILITY` and `mcp.INVALID_REQUEST_STATE`, with `why`, `fix` and `link` in `data`. A tool that misuses them now gets a JSON-RPC error instead of an `isError` result. State sealed with `defineRequestState` before this release still opens.

- [#562](https://github.com/nuxt-modules/mcp-toolkit/pull/562) [`4d77420`](https://github.com/nuxt-modules/mcp-toolkit/commit/4d7742082f18e3e438640ab2b055b7741f6b83ed) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Show each caller only the tools they may use. A tool's `enabled(event)` decides whether this caller has it, and a server's `toolEnabled(tool, event)` sets one rule for every tool, receiving each tool as `definitions` lists it. A tool is listed and callable only when both return `true`. Both run after authentication and `authorize`, once per request that lists or calls tools.

  ```ts
  // server/mcp/tools/delete-project.ts
  export default defineMcpTool({
    tags: ['internal'],
    enabled: (event) => event.context.oauth?.role === 'admin',
    handler: () => deleteProject(),
  })

  // server/mcp/index.ts
  export default defineMcpServer({
    toolEnabled: (tool, event) =>
      !tool.tags?.includes('internal') || event.context.oauth?.employee === true,
  })
  ```

  A hidden tool is missing from `tools/list` and answers `Tool not found` when called, like a name that does not exist; `X-MCP-Tools` and scope challenges do not reveal it either. A call to a hidden tool reaches observers and the `mcp:auth` hook as a denial with `stage: 'enabled'`. `definitions` stays the full catalog. Both work on the `h3-mcp` and `sdk` engines, and endpoints that use neither keep the static catalog path.

- [#510](https://github.com/nuxt-modules/mcp-toolkit/pull/510) [`89f3273`](https://github.com/nuxt-modules/mcp-toolkit/commit/89f32739dec7edd115c2ba11978e874c2378e486) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add a PostHog MCP Analytics observer. `posthog(client)` from `nitro-mcp-toolkit/posthog` (`@nuxtjs/mcp-toolkit/posthog`) takes the `posthog-node` 6 client your app already creates and sends `$mcp_tool_call` for each tool call, `$exception` for each tool that throws, and `$mcp_feedback` for each agent feedback report, in the schema PostHog's MCP Analytics dashboards read. Add it to `observers` in a server's `index.ts` or `createMcpHandler`. Tool arguments and results are never sent; agent intent, error messages and feedback text are scrubbed of credentials and personal data. Anonymous calls create no person profile; return a person from `identify` to attribute calls to your users. Set `flush: true` on serverless and edge runtimes to flush through `event.waitUntil`.

  Observers' request info now carries the server `version`.

- [#515](https://github.com/nuxt-modules/mcp-toolkit/pull/515) [`5f92295`](https://github.com/nuxt-modules/mcp-toolkit/commit/5f92295357ede3bbfad6a2b3df7b73243483fb13) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The PostHog observer now also sends `$mcp_tools_list` with the listed tool names, `$mcp_resource_read` with the scrubbed resource URI (never the body), and `$mcp_initialize` when a 2025-revision client connects, so PostHog's "MCP clients" insight and its listed-but-never-called query work. `posthog(client, { payloads: true })` sends each tool call's arguments as `$mcp_parameters` and its result as `$mcp_response`, after PostHog's redaction: credential keys are replaced, strings are scrubbed, media is replaced with placeholders, and each event stays under 100 KB.

  Observers can define a `message` hook, which receives every JSON-RPC message an endpoint answered, with its params, its result or error, and its legacy session.

- [#555](https://github.com/nuxt-modules/mcp-toolkit/pull/555) [`d272301`](https://github.com/nuxt-modules/mcp-toolkit/commit/d2723012d36714a4c6b91fbac60559d1be7dfb81) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Observability now reports how large each result is. `McpOperationEnd` and `mcp:tool:called` carry `responseBytes`, the UTF-8 size of the result as JSON, and `estimatedResponseTokens`, that size divided by 4 and rounded up. The size is measured once per operation, the same way on the h3-mcp and SDK engines, and is absent when the handler threw or was refused.

  The built-in integrations record it without any capture option: OpenTelemetry spans as `mcp.response.bytes` and `mcp.response.estimated_tokens`, evlog wide events as `mcp.response.bytes` and `mcp.response.estimated_tokens`, and PostHog `$mcp_tool_call` and `$mcp_resource_read` events as `$mcp_response_bytes` and `output_tokens`. With PostHog `payloads`, an event whose `$mcp_response` was shortened to fit the 100 KB limit now carries `$mcp_response_truncated: true`, while `$mcp_response_bytes` still reports the full size.

- [#507](https://github.com/nuxt-modules/mcp-toolkit/pull/507) [`168d00d`](https://github.com/nuxt-modules/mcp-toolkit/commit/168d00d62a6ffa93913e8da4b170a58676568108) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Protocol extensions now run on both engines. `defineMcpExtension` describes an extension once (its `id`, advertised `settings`, JSON-RPC `methods` and claimed `resultType`s), and both the default engine and the SDK engine serve it. Install extensions from `<dir>/extensions.ts`, or with the new `extensions` option of `createMcpHandler`.

  The tasks extension (SEP-2663) is built in on this contract, so it no longer needs `h3-mcp/tasks`:

  ```ts
  // server/mcp/extensions.ts
  import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

  export default defineMcpExtensions([mcpTasks({ max: 100 })])
  ```

  A tool answers with `mcpTask(event, { run })` after checking `canCreateTask(event)`; clients poll `tasks/get`, answer `task.requestInput` with `tasks/update`, and cancel with `tasks/cancel`. `hasClientExtension` and `requireClientExtension` check a client's declared extensions. Task status notifications are not sent yet.

  An extensions file on an SDK endpoint no longer fails the build: toolkit extensions run there, and an h3-mcp plugin (such as `mcpUi()`) is refused with `mcp.UNSUPPORTED_BY_ENGINE` when the handler is created.

- [#507](https://github.com/nuxt-modules/mcp-toolkit/pull/507) [`168d00d`](https://github.com/nuxt-modules/mcp-toolkit/commit/168d00d62a6ffa93913e8da4b170a58676568108) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The SDK engine (`engine: 'sdk'`) now serves legacy sessions and `era: 'legacy'`, which it used to refuse with `mcp.UNSUPPORTED_BY_ENGINE`. Sessions answer as they do on the default engine: `initialize` opens one and returns its `MCP-Session-Id`, later requests without it get HTTP `400`, an unknown ID gets `404`, `DELETE` ends it, `maxSessions` caps them (1,000 with `session: true`), and `event.context.mcp.sessionId` is set on legacy requests. Each request in a session still reaches its handlers with its own event. An `era: 'legacy'` endpoint refuses 2026-07-28 requests with HTTP `400`. Extension plugins remain h3-mcp only.

- [#565](https://github.com/nuxt-modules/mcp-toolkit/pull/565) [`b8dc700`](https://github.com/nuxt-modules/mcp-toolkit/commit/b8dc70013fe62fec511a2b8f97e05fae8cd32358) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Serve Agent Skills over MCP (SEP-2640, `io.modelcontextprotocol/skills`) on both engines.

  Put each skill in its own directory under `server/mcp/skills/`, with a `SKILL.md` and any files it refers to. The folder is read at build time and bundled into the server, so it needs no filesystem at runtime; a skill that breaks the Agent Skills rules fails the build with `mcp.INVALID_SKILL`. To serve skills kept elsewhere in the repository, name their folders in the module options, such as `mcp: { skills: ['skills', '.agents/skills'] }`; they are inlined and watched the same way, after `server/mcp/skills/`.

  For skills that depend on the caller, return them from `skills` in `defineMcpServer` or `createMcpHandler`:

  ```ts
  export default defineMcpServer({
    skills: async (event) => {
      const org = await requireOrganization(event)
      return org.skills.map((skill) => ({
        path: `${org.slug}/${skill.slug}`,
        files: { 'SKILL.md': skill.body },
      }))
    },
  })
  ```

  The toolkit serves `skills/list`, `skills/get`, `resources/directory/read`, `sha256` digests and cache fields to `2026-07-28` clients, and every skill file as a `skill://` resource on both revisions. Frontmatter is parsed with `yaml` (YAML 1.2's core schema), which keeps values such as dates as written. `SKILLS_EXTENSION` is exported.

- [#566](https://github.com/nuxt-modules/mcp-toolkit/pull/566) [`b76867f`](https://github.com/nuxt-modules/mcp-toolkit/commit/b76867fc397a019dc9a57e850000fc653c6a83a1) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Expand `nitro-mcp-toolkit/testing` (re-exported from `@nuxtjs/mcp-toolkit/testing`) with catalog auditing, server-less Vercel AI SDK bridging, and single-tool testing helpers, and align `toolResult()` typing with `outputSchema`:

  - `auditMcpHandler(handler, options?)` audits an MCP handler's advertised catalog in memory: `tools/list` UTF-8 byte and estimated token budgets (`maxCatalogBytes`, `maxCatalogTokens`), missing or over-length tool descriptions (`maxDescriptionLength`, default `300`), undocumented parameters, missing behavioral `annotations`, missing root `type: "object"`, unreferenced `$defs`/`definitions`, optional live execution of JSON Schema `examples` and `_meta.inputExamples` (`executeExamples: 'read-only' | true`), and prompt tool-reference validation.
  - `toAiSdkTools(handler, options?)` bridges an in-memory `McpFetchHandler` directly into a Vercel AI SDK `ToolSet` (`generateText` / Evalite) without running an HTTP server or installing `@ai-sdk/mcp`.
  - `structuredOf<T>(result)` reads typed `structuredContent` from a tool result and throws a clear error when absent; `invokeMcpTool(tool, args?, options?)` runs one `defineMcpTool` definition through the real MCP pipeline in memory with optional `era`, `headers`, `url`, and per-request `context`.
  - `createMcpTestClient` now loads optional peer `@modelcontextprotocol/client` dynamically and throws an actionable install hint when it is missing, so the other testing helpers work without `@modelcontextprotocol/client` installed.
  - `toolResult()` and `McpToolResult<T>` now type-check `structuredContent` against a tool's `outputSchema` (allowing `isError: true` envelopes without `structuredContent`).

- [#547](https://github.com/nuxt-modules/mcp-toolkit/pull/547) [`0353426`](https://github.com/nuxt-modules/mcp-toolkit/commit/0353426f4cb8865a1c2f3af4d5196a0b4e786540) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A tool that throws an error other than an H3, Nitro, Nuxt or evlog error no longer sends its message to the client. The result is the toolkit's evlog error `mcp.TOOL_FAILED` (`The tool "<name>" failed on the server.`, with a why, a fix and a docs link), the original is logged with `console.error`, and observers still receive it. With `NODE_ENV=development` the message is sent as before. Throw evlog's `createError` for a message the model should read; evlog and H3 errors keep their message, status and details at any status.

  ```ts
  import { createError } from 'evlog'

  throw createError({
    status: 400,
    message: 'The denominator must not be zero.',
    fix: 'Ask the user for another value.',
  })
  ```

  A plain object returned without an `outputSchema` is now sent as `structuredContent` too. Tool results and error data are serialized as compact JSON instead of indented JSON. Arrays stay text only, since 2025 protocol revisions require `structuredContent` to be an object.

- [#457](https://github.com/nuxt-modules/mcp-toolkit/pull/457) [`afa4026`](https://github.com/nuxt-modules/mcp-toolkit/commit/afa4026fcec86149b8680ba99453ff2f80d632f7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Errors now explain themselves to the model, the same way on every engine, and follow the MCP specification. Throw the errors you already use in Nitro, Nuxt or H3, or evlog's `createError`; the toolkit has no error class of its own to learn.

  A tool that throws evlog's `createError` sends its `why`, `fix` and `link` to the model after `[status] message`:

  ```text
  [402] Payment failed
  Why: The card was declined
  Fix: Ask the user for another card
  More info: https://example.com/errors/payment
  ```

  A resource or prompt that throws a 4xx error (`createError({ status: 404 })`, `HTTPError`, or evlog) now answers `-32602` with its message, and a resource adds its `uri` to `data`, as the specification requires for a missing resource. Other errors stay `-32603` with the message kept on the server.

  `McpJsonRpcError` is no longer exported: a tool's failures are `isError` results, and the protocol errors the specification describes are raised by the toolkit. Those carry a stable `id`, `why`, `fix` and `link` in `data`; a missing scope is `mcp.INSUFFICIENT_SCOPE`, documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors.

### Patch Changes

- [#571](https://github.com/nuxt-modules/mcp-toolkit/pull/571) [`203e7a4`](https://github.com/nuxt-modules/mcp-toolkit/commit/203e7a493724f0f8627d44286a6584ce4e9a621d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Convert each tool's input schema to JSON Schema once per endpoint instead of on every `tools/list` request. Listing 1,000 tools no longer runs 1,000 schema conversions per request; the advertised schemas are unchanged.

- [#573](https://github.com/nuxt-modules/mcp-toolkit/pull/573) [`d65caac`](https://github.com/nuxt-modules/mcp-toolkit/commit/d65caac3dc288b3e26941f26f0fdcb91526b322e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Run `enabled` and `toolEnabled` only for the tools a request can reach. A `tools/call` used to check every tool in the catalog to answer for one; it now checks the called tool, and `X-MCP-Tools` checks the tools it names. `tools/list` still checks every tool, and each tool is still checked at most once per request.

- [#575](https://github.com/nuxt-modules/mcp-toolkit/pull/575) [`5f66bdc`](https://github.com/nuxt-modules/mcp-toolkit/commit/5f66bdc2a5d8de403c6b4f0f179e90774e368625) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Hand the h3-mcp engine only the called tool for a 2026-07-28 `tools/call`, instead of the whole catalog. h3-mcp resolved and searched every tool on each request, so a call's cost grew with the number of tools; a call on a 5,000-tool endpoint now takes about a quarter of the time. Listing, 2025-revision requests and the SDK engine are unchanged.

- [#572](https://github.com/nuxt-modules/mcp-toolkit/pull/572) [`fa3ae5a`](https://github.com/nuxt-modules/mcp-toolkit/commit/fa3ae5a750c6846e74b0c2ca6ab55353b2c02c52) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Measure a result's size only when an observer watches the call. Every endpoint traces by default, so every tool call, resource read and prompt serialized its whole result an extra time to count its bytes, even with no OpenTelemetry tracer registered. Observers, `mcp:tool:called` and traced requests still receive `responseBytes` and `estimatedResponseTokens` as before.

- [#559](https://github.com/nuxt-modules/mcp-toolkit/pull/559) [`ba31310`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba3131061ae2a241ed9fa4b52cb2e8d13f8c188a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - An endpoint that puts MCP fields on evlog's wide event now checks the installed `evlog` before it builds. With evlog older than 2.38.0, or not installed, the build stops with `mcp.UNSUPPORTED_EVLOG`, which names the installed version and the fix: upgrade `evlog`, or set `evlog: false` on the endpoint. Before, `nuxt prepare` passed and the bundler failed later with `"getRedactConfig" is not exported by "evlog/dist/toolkit.mjs"`.

- [#564](https://github.com/nuxt-modules/mcp-toolkit/pull/564) [`c8f04ea`](https://github.com/nuxt-modules/mcp-toolkit/commit/c8f04ea22eae454f0321414c3c4f05eb6d054fa9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `toolResult({ content: [], structuredContent })` now generates fallback JSON text when `structuredContent` is falsy (`0`, `false`, `""`, or `null`), including on `isError: true` results. Previously a truthiness check left `content` empty (or fell back to `"Tool execution failed"` on error results) for falsy structured values.

- [#488](https://github.com/nuxt-modules/mcp-toolkit/pull/488) [`6dc3ffa`](https://github.com/nuxt-modules/mcp-toolkit/commit/6dc3ffaeb2b675ecabaeeec78d1b5190d4fbf44e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Include an evlog error's code in the `isError` text a tool returns. An error from an app's catalog now reads `[402] billing.PAYMENT_DECLINED: Payment failed`, followed by its why, fix and link as before, so the model can name the error it hit.

- [#550](https://github.com/nuxt-modules/mcp-toolkit/pull/550) [`bead913`](https://github.com/nuxt-modules/mcp-toolkit/commit/bead913463c9d0dcf847f642aca2d37fd049f2ca) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Tools whose `outputSchema` is not an object, such as `z.array(item)` or `z.number()`, now work. A primitive return is sent as `structuredContent` on every revision. On 2025 revisions, which only accept objects, the result reaches the client as `structuredContent: { result: value }` and the schema is advertised wrapped the same way, as the official MCP SDK does. Before, one such tool made `tools/list` fail for every 2025-era client on the default engine.

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Keep continuation helpers compatible with Nuxt's Nitro 2 host types. Input-response helpers and signed request-state codecs now expose canonical H3 v2 event signatures while retaining the shared engine's function references and inferred response types. The test client accepts a request-only fetch handler, including a composed Nuxt handler.

- [#501](https://github.com/nuxt-modules/mcp-toolkit/pull/501) [`66685eb`](https://github.com/nuxt-modules/mcp-toolkit/commit/66685eb1d9cba60589078cf1f5b2327dcbc11751) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The `mcp:auth` hook and an observer's `auth` callback now report every authentication decision. A request with no credential or a malformed one is reported as a denied `authenticate` decision with no `scheme`, a static `auth.tokens` match as a granted one, and an OAuth token that verifies without a `sub` on an endpoint with `authorize` as denied, matching the `401` it receives. Before, these requests reached `mcp:request:end` as `unauthenticated` or succeeded without any `mcp:auth` event.

- [#558](https://github.com/nuxt-modules/mcp-toolkit/pull/558) [`e2c95cd`](https://github.com/nuxt-modules/mcp-toolkit/commit/e2c95cdb4fb1b47e92a19b5009826db3e6d6bb48) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Outside production, reading `event.node` on an MCP event that no Node.js request serves, such as one from `handler.fetch()` or `createMcpTestClient`, now logs a warning once. It names the replacements: H3 v1 helpers such as `getRequestURL(event)` and `getHeader(event, name)`, and on Nuxt 4 with Nitro 2 the event helpers of `nuxt/server`, read `event.node` and throw there. Read `event.url` and `event.req.headers` instead, and call `useRuntimeConfig()` without an event. `event.node` stays `undefined`, as before.

- [#434](https://github.com/nuxt-modules/mcp-toolkit/pull/434) [`733a68c`](https://github.com/nuxt-modules/mcp-toolkit/commit/733a68c96e127b02660863534269e385591f4523) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Support Nitro `3.0.261103-rc`, the release Nuxt 4.7 requires when an app opts into Nitro v3. npm now installs the toolkit next to it, `mcp()` typechecks as a module of that release, and development servers rebuild when a definition file appears, on that release and in Nuxt 4.7 with Nitro v3. The release candidates no longer generate types, so on them only `mcp` is typed in `nitro-mcp-toolkit/servers`; import other servers from their handler id, such as `import adminMcp from '#mcp/admin-mcp/handler'`. Nitro 2 keeps typing every generated export.

- [#514](https://github.com/nuxt-modules/mcp-toolkit/pull/514) [`6e2ef94`](https://github.com/nuxt-modules/mcp-toolkit/commit/6e2ef946438b88ab9038baab95232a0ed455a260) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Named imports from `nitro-mcp-toolkit/servers`, such as `import { adminMcp } from 'nitro-mcp-toolkit/servers'`, now typecheck in Nuxt server code. The module adds the generated declaration of every endpoint to Nuxt's server types, which previously never included it. `mcp()` also returns its endpoint's `exportName`.

- [#405](https://github.com/nuxt-modules/mcp-toolkit/pull/405) [`a9561e5`](https://github.com/nuxt-modules/mcp-toolkit/commit/a9561e5ca0f27e176c5ef937275c7158fc9a8347) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Move the Nuxt module onto the shared Nitro MCP runtime, requiring Nuxt 4.6 or later. Use complete Standard Schema definitions such as `z.object(...)`, explicit request events, and `mcp.servers` for independent endpoint directories and layer overrides. With an input schema, handlers receive `(args, event)`; without one they receive `event`.

  Remove Code Mode, session storage helpers, SDK escape hatches, ambient logger/elicitation wrappers, registry queries, per-definition result caching, and duplicate transport providers. Keep application state and caching in application services; use shared engine helpers for continuations and notifications. Built-in MCP Apps remain deferred.

  Nuxt middleware context and disconnect cancellation reach both discovered and manually composed endpoints. Modern and legacy clients use the shared protocol engine. Public MCP event types now use `h3/generic`, so Nuxt's H3 v1 alias does not change their web-standard request type.

- [#503](https://github.com/nuxt-modules/mcp-toolkit/pull/503) [`ea76961`](https://github.com/nuxt-modules/mcp-toolkit/commit/ea76961f80d300075ac704c85493633d3cc45141) Thanks [@HugoRCD](https://github.com/HugoRCD)! - On an OAuth endpoint, a modern call refused for a missing scope now returns HTTP `403` with the `insufficient_scope` challenge even when the request carries a progress token. Before, the answer was streamed and the refusal arrived inside a `200`, so clients could not step up.

  When the authorization server's key set cannot be fetched or read, OAuth endpoints answer `503` instead of `401`, so clients no longer loop back to sign-in during an outage.

  A refused token now gets `error="invalid_token"` and an `error_description` naming the failed check on its `401` challenge, and the `mcp:auth` decision carries the same `reason`, such as `expired` or `audience_mismatch`. evlog records it as `mcp.auth.reason`.

  OAuth configured in a server's `index.ts` now gets the `/.well-known/oauth-authorization-server` route for older clients, as `oauth` in module options already did. The module leaves the route to the app when it has its own route file there, and does not proxy an issuer whose metadata is that same root route.

- [#559](https://github.com/nuxt-modules/mcp-toolkit/pull/559) [`ba31310`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba3131061ae2a241ed9fa4b52cb2e8d13f8c188a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `@opentelemetry/api` is now an optional peer (`^1.9.0`) instead of a dependency pinned to `>=1.9.0 <1.10.0`. On Vercel, the module registers `@vercel/otel` through the app's own copy of the API. Before, an app on `@opentelemetry/api` 1.10 got a second 1.9 copy, and spans it created itself, such as with `trace.getTracer()` in a tool, were silently dropped because API 1.10 does not read a tracer provider that 1.9 registered. `@vercel/otel` still ships with the toolkit, so Vercel tracing needs no install. Apps on API 1.10 see a pnpm peer warning from the OpenTelemetry SDK 2.x packages `@vercel/otel` uses, until it moves to SDK 3; tracing works.

- [#556](https://github.com/nuxt-modules/mcp-toolkit/pull/556) [`573a669`](https://github.com/nuxt-modules/mcp-toolkit/commit/573a6693d2baee10418c323593a07d2199fb9495) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Tools with an `outputSchema` now send the value the schema parsed instead of the raw handler return, in `structuredContent` and in the generated JSON text. A handler may leave out fields that have a `.default()`, as its types already allowed, and clients receive them filled in; transforms and pipes reach the client applied. Before, such a result went out without its default fields, and strict clients refused it against the advertised schema. `structuredContent` in a `toolResult()` envelope is replaced with the parsed value too; its `content` blocks are sent as written.

- [#483](https://github.com/nuxt-modules/mcp-toolkit/pull/483) [`2ee004d`](https://github.com/nuxt-modules/mcp-toolkit/commit/2ee004dbc4b25143264da17e68bb6239bfd16d02) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The MCP spec types the toolkit exports (`CallToolResult`, `ContentBlock`, `GetPromptResult`, `ReadResourceResult`, `InputRequiredResult`, `Icon`, `ToolAnnotations`, `StandardTypedV1`, …) are now declared by the toolkit instead of re-exported from h3-mcp. Their shapes are unchanged, so code that imports them needs no change, and the published declarations reference h3-mcp only for extension plugins.

- [#429](https://github.com/nuxt-modules/mcp-toolkit/pull/429) [`a6c0a4b`](https://github.com/nuxt-modules/mcp-toolkit/commit/a6c0a4b35ae702ef94d4e8989bb2147635ac7e29) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Only accept `notifications/cancelled` within a legacy session. On endpoints without legacy sessions, which is the default, the notification is acknowledged and ignored, and a batch containing one is refused with HTTP 400. Requests are still cancelled when their response stream closes. Enable `session` to keep notification-based cancellation for legacy clients.

- [#521](https://github.com/nuxt-modules/mcp-toolkit/pull/521) [`0f0896f`](https://github.com/nuxt-modules/mcp-toolkit/commit/0f0896fa3f6999640aa4c33a5f17d7bf95efb61a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The PostHog observer now sends `$mcp_client_name` and `$mcp_client_version` on every event of a legacy session, not only on `$mcp_initialize`, so PostHog's Harness column and client breakdowns recognise 2025-revision clients. The observer remembers each session's client from its handshake, for up to 1,000 sessions per server instance; a request that reaches an instance which did not see the handshake still arrives without a client.

- [#554](https://github.com/nuxt-modules/mcp-toolkit/pull/554) [`ba9f2dd`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba9f2dd1721ead1a66a745a2f3ace1df7c82cb89) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A definition whose `inputSchema`, `outputSchema` or `payloadSchema` is not a Standard Schema, such as a 0.x raw Zod shape `{ text: z.string() }`, now fails with `mcp.INVALID_DEFINITIONS`, naming the definition, its file and the field, and pointing to `z.object()`. Before, it failed with `TypeError: Cannot read properties of undefined (reading 'vendor')`, which named neither, and an event type with such a `payloadSchema` failed as soon as its file was imported.

- [#466](https://github.com/nuxt-modules/mcp-toolkit/pull/466) [`a5323fd`](https://github.com/nuxt-modules/mcp-toolkit/commit/a5323fd99c61915726ae65c4c2cd607f8a9c8777) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Harden request handling found by a security review.

  - On an endpoint without legacy sessions, origin and authentication now run before the cancellation guard reads the request body, so an unauthenticated caller can't make the endpoint buffer a body when `limits.maxBodySize` is lifted.
  - Tracing no longer reads more than 4 MiB of a body before authentication, records no spans for a batch over `limits.maxBatchSize`, and marks notifications in a refused request as failed instead of successful.
  - The SDK engine applies `limits.maxBatchSize` (default `50`, answered with `413`) before dispatching a batch, and counts `subscriptions/listen` streams across requests to one endpoint, so its 1024-subscription limit holds.
  - `session: true` now caps legacy sessions at 1000, as documented. Set `maxSessions` to change it.
  - `evlog({ result: true })` applies `redact` rules inside a tool result's JSON text, including the text the toolkit generates from a returned object, instead of only to `structuredContent`.

- [#511](https://github.com/nuxt-modules/mcp-toolkit/pull/511) [`efe5dcc`](https://github.com/nuxt-modules/mcp-toolkit/commit/efe5dcce7ac31a1a7c5d6e929f07fa8e0abc78a0) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The experimental SDK engine no longer advertises protocol extensions, such as `mcpTasks()`, to 2025-era clients in `initialize`. Their methods are served only on the 2026-07-28 revision, so those clients were offered an extension they could not call. This matches the default h3-mcp engine.

- [#563](https://github.com/nuxt-modules/mcp-toolkit/pull/563) [`ed554a2`](https://github.com/nuxt-modules/mcp-toolkit/commit/ed554a273fe919839c112f118ea0d2f36fa45c95) Thanks [@HugoRCD](https://github.com/HugoRCD)! - - Shorten the default descriptions for the optional `context` (`intent: true`) and `llm_model` (`model: true`) arguments to concise 8–9 word prompts with neutral model examples, and stop injecting `llm_model` onto `send-feedback` (which still records client `_meta` models when present).
  - Coerce string prompt arguments for primitive schema fields (`number`, `integer`, `boolean`, and `null`) before Standard Schema validation in `defineMcpPrompt()`, so schemas using `z.number()` or `z.boolean()` work with spec-compliant MCP clients without `z.coerce.*`.
  - Accept `feedback: true` and `feedback: false` in `createMcpHandler()` and `defineMcpServer()`, matching `nuxt.config.ts`, `intent: true`, and `model: true`.

- [#423](https://github.com/nuxt-modules/mcp-toolkit/pull/423) [`a4e7919`](https://github.com/nuxt-modules/mcp-toolkit/commit/a4e7919845fd71f167053254faaba5a3d63006ce) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Development servers no longer miss a definitions directory created after startup. The watcher now attaches before it checks the directory, so a folder or file that appears in between still triggers a rebuild.

## 1.0.0-beta.2

### Minor Changes

- [#542](https://github.com/nuxt-modules/mcp-toolkit/pull/542) [`7f1d76f`](https://github.com/nuxt-modules/mcp-toolkit/commit/7f1d76f16c3aa5c998d6a652ac9a144bbae9f187) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `betterAuth()` now defaults `issuer` to Better Auth's base path on the site origin, such as `https://example.com/api/auth`. That is the `iss` Better Auth's OAuth provider writes unless its JWT plugin sets `jwt.issuer`. The old default, the bare origin, advertised the wrong authorization server and refused every token. Apps that set `jwt.issuer` to the origin in Better Auth must now pass the same value:

  ```ts
  export default defineMcpServer({ oauth: betterAuth({ issuer: '/' }) })
  ```

  Generated server code imports `nitro-mcp-toolkit` by name. A Nuxt app installed with pnpm without hoisting only has the toolkit as an indirect dependency, so every route answered `500 Cannot find package 'nitro-mcp-toolkit'`. The modules now resolve it from their own install on Nitro 2 and Nitro 3.

  A route file under `server/routes/.well-known/oauth-authorization-server/`, such as the path-inserted `api/auth.get.ts`, no longer turns off the toolkit's root `/.well-known/oauth-authorization-server` route. Only an `index` file there replaces it.

  In development, the first request for the protected-resource metadata reads the issuer's authorization-server metadata once and warns when clients cannot find it, when it names another issuer, or when it offers refresh tokens without the `offline_access` scope.

- [#560](https://github.com/nuxt-modules/mcp-toolkit/pull/560) [`a1f1673`](https://github.com/nuxt-modules/mcp-toolkit/commit/a1f167313ee3e530c776ac7f086eabfb8822933f) Thanks [@HugoRCD](https://github.com/HugoRCD)! - MCP Events webhook delivery now knows who each delivery is for, and subscriptions can live in the application's own table.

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

- [#540](https://github.com/nuxt-modules/mcp-toolkit/pull/540) [`c97f751`](https://github.com/nuxt-modules/mcp-toolkit/commit/c97f7512de1e1c5884be23b26aa7b0adc634e2ae) Thanks [@async](https://github.com/async)! - Add `accounts()` (`nitro-mcp-toolkit/oauth/accounts`, re-exported as `@nuxtjs/mcp-toolkit/oauth/accounts`) to sign MCP clients in with the app's own users.

  The endpoint becomes a small OAuth 2.1 authorization server: RFC 8414 metadata, client ID metadata documents, dynamic registration, PKCE S256, a consent page per client, and access tokens bound to the endpoint's URL. It reads the signed-in user from the app's session and sends signed-out users to its login page, so any provider the app already signs in with, such as GitHub through `nuxt-auth-utils` or Better Auth, works here too. It keeps no storage: everything it issues is encrypted under a key that the Nuxt module derives from `appSecret` (`NUXT_APP_SECRET`), so it needs no new environment variable. With bare Nitro, pass `secret` or set `NITRO_MCP_OAUTH_SECRET`; `secret` may also be a function that returns it on first use. The scopes a client can receive are the ones definitions declare, and `authorize` applies to these tokens as to any other.

  ```ts
  import { defineMcpServer } from 'nitro-mcp-toolkit'
  import { accounts } from 'nitro-mcp-toolkit/oauth/accounts'

  // server/mcp/index.ts
  export default defineMcpServer({
    oauth: accounts({
      login: '/login',
   (event) => (await getUserSession(event)).user, // any session, with a `sub`
      consent: '/oauth/consent', // optional: your own consent page
    }),
  })
  ```

  Without `consent`, the endpoint serves a plain built-in consent page. With it, the browser goes to the app's page, which reads an `McpConsentRequest` from `<route>/oauth/consent?request=<id>` and posts the decision back as a form. `mcp()` mounts the authorization server under the endpoint's route (`/mcp/oauth/*`), with its RFC 8414 document at `/.well-known/oauth-authorization-server/mcp`. Each endpoint is its own issuer, so tokens, codes and registered clients never carry over between endpoints. Clients whose metadata document declares `token_endpoint_auth_method: private_key_jwt`, such as agents connected through Vercel Connect, sign every token request with a key from their `jwks` or `jwks_uri`. A grant lasts 30 days from the client's last refresh. Consent is remembered per account, client and scope, so a client asking for more scopes sees the consent page again, and tokens carry only the scopes granted, never scope claims from the session. Pass `fetch` to fetch metadata documents and `jwks_uri` through a client that resolves and pins public addresses. `McpOAuth` gains an optional `routesHandler` for composed routes that mount it themselves.

- [#561](https://github.com/nuxt-modules/mcp-toolkit/pull/561) [`98cd867`](https://github.com/nuxt-modules/mcp-toolkit/commit/98cd867032204ff30c2cdf156700a3ebb9de5668) Thanks [@HugoRCD](https://github.com/HugoRCD)! - An OAuth endpoint can serve some definitions without sign-in. Set `anonymous: true` next to `oauth`, and mark the tools, resources and prompts that work without an account with `public: true`:

  ```ts
  // server/mcp/index.ts
  export default defineMcpServer({ oauth: betterAuth(), anonymous: true })

  // server/mcp/tools/search-docs.ts
  export default defineMcpTool({ public: true, handler: ({ query }) => searchDocs(query) })
  ```

  A request without any credential is then served instead of answered with `401`. It can list every definition and call the public ones, where `event.context.oauth` is `undefined` and `authorize` does not run. A presented token that fails verification still gets `401 invalid_token`, so a client with an expired token refreshes it instead of losing access.

  A private tool called without a token, or without its scopes, does not run. It returns an `isError` result whose `_meta["mcp/www_authenticate"]` holds the sign-in challenge, and every tool advertises `_meta.securitySchemes` (`noauth` and `oauth2` for public tools, `oauth2` with its scopes for private ones). Together they make ChatGPT apps built with the OpenAI Apps SDK offer sign-in for that tool. A private resource or prompt answers `401` with the endpoint's challenge (`mcp.SIGN_IN_REQUIRED`, `-32001`), and an anonymous `resources/list` leaves out what private templates enumerate.

  `anonymous` without `oauth`, `public` on an endpoint without `anonymous`, and `public` together with `scopes` are configuration errors. `handler.definitions` reports `public: true` on public definitions.

- [#546](https://github.com/nuxt-modules/mcp-toolkit/pull/546) [`4fba276`](https://github.com/nuxt-modules/mcp-toolkit/commit/4fba27612641aa2c6783827fe695498e301cea1c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth servers accept API keys from the app's own store through `apiKeys`, next to signed-in users on the same endpoint. `verify` runs on every request and returns the key's claims, which land on `event.context.oauth` as a token's would, so `authorize`, `scopes` and handlers read people and keys the same way. Keys come in `x-api-key` (or `header`), and with `bearerPrefix` also as `Authorization: Bearer sk_…`. `createMcpOAuth`, `betterAuth()`, `clerk()`, `okta()`, `workos()` and `accounts()` all take it.

  ```ts
  export default defineMcpServer({
    oauth: betterAuth({
      apiKeys: {
        bearerPrefix: 'sk_',
        verify: async (key) => {
          const row = await findApiKey(key)
          return row && { sub: `key:${row.id}`, org_id: row.orgId, scope: row.scopes.join(' ') }
        },
      },
    }),
  })
  ```

  Plain `auth` gets the same identity without OAuth: `validate` may return claims instead of `true`, which land on `event.context.oauth`, and `authorize` now runs with `auth` as well as `oauth`. Static `tokens` name no caller, so `authorize` refuses them. The `mcp.AUTHORIZE_WITHOUT_OAUTH` error is renamed `mcp.AUTHORIZE_WITHOUT_AUTH` and raised only when the endpoint has neither.

  Requests refused before they reach a definition now answer a JSON-RPC error with a stable `data.code`, such as `unauthorized`, `expired`, `api_key_rejected` or `forbidden`, and a `fix`, instead of `{ "error": "Unauthorized" }`. The status and `WWW-Authenticate` challenge are unchanged. Throw `mcpRefusal({ status, code, message, fix, retryAfter })` from `verify`, `apiKeys.verify` or `authorize` to refuse with your own status and body, such as a `429` with `Retry-After`, and pass `onRefused` to `defineMcpServer` to rewrite refusals, for example to translate them.

- [#540](https://github.com/nuxt-modules/mcp-toolkit/pull/540) [`c97f751`](https://github.com/nuxt-modules/mcp-toolkit/commit/c97f7512de1e1c5884be23b26aa7b0adc634e2ae) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `authorize` can return the scopes a user may use instead of `true`. A call then needs its scopes in both the token and that list, so a demoted user loses a scope on their next request even with an unexpired token. `event.context.oauth.scope` holds only the scopes in both, and a scope `authorize` leaves out is refused without an `insufficient_scope` challenge, since signing in again can't grant it.

  ```ts
  export default defineMcpServer({
    oauth: accounts({ login: '/login', user }),
    authorize: async ({ sub }) => ((await isAdmin(sub)) ? ['read', 'admin'] : ['read']),
  })
  ```

  With `accounts()`, the consent page also shows and grants only those scopes. Such an endpoint logs a warning at startup when definitions declare scopes and `authorize` is missing, because every signed-in user can then receive every scope.

- [#562](https://github.com/nuxt-modules/mcp-toolkit/pull/562) [`4d77420`](https://github.com/nuxt-modules/mcp-toolkit/commit/4d7742082f18e3e438640ab2b055b7741f6b83ed) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Show each caller only the tools they may use. A tool's `enabled(event)` decides whether this caller has it, and a server's `toolEnabled(tool, event)` sets one rule for every tool, receiving each tool as `definitions` lists it. A tool is listed and callable only when both return `true`. Both run after authentication and `authorize`, once per request that lists or calls tools.

  ```ts
  // server/mcp/tools/delete-project.ts
  export default defineMcpTool({
    tags: ['internal'],
    enabled: (event) => event.context.oauth?.role === 'admin',
    handler: () => deleteProject(),
  })

  // server/mcp/index.ts
  export default defineMcpServer({
    toolEnabled: (tool, event) =>
      !tool.tags?.includes('internal') || event.context.oauth?.employee === true,
  })
  ```

  A hidden tool is missing from `tools/list` and answers `Tool not found` when called, like a name that does not exist; `X-MCP-Tools` and scope challenges do not reveal it either. A call to a hidden tool reaches observers and the `mcp:auth` hook as a denial with `stage: 'enabled'`. `definitions` stays the full catalog. Both work on the `h3-mcp` and `sdk` engines, and endpoints that use neither keep the static catalog path.

- [#555](https://github.com/nuxt-modules/mcp-toolkit/pull/555) [`d272301`](https://github.com/nuxt-modules/mcp-toolkit/commit/d2723012d36714a4c6b91fbac60559d1be7dfb81) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Observability now reports how large each result is. `McpOperationEnd` and `mcp:tool:called` carry `responseBytes`, the UTF-8 size of the result as JSON, and `estimatedResponseTokens`, that size divided by 4 and rounded up. The size is measured once per operation, the same way on the h3-mcp and SDK engines, and is absent when the handler threw or was refused.

  The built-in integrations record it without any capture option: OpenTelemetry spans as `mcp.response.bytes` and `mcp.response.estimated_tokens`, evlog wide events as `mcp.response.bytes` and `mcp.response.estimated_tokens`, and PostHog `$mcp_tool_call` and `$mcp_resource_read` events as `$mcp_response_bytes` and `output_tokens`. With PostHog `payloads`, an event whose `$mcp_response` was shortened to fit the 100 KB limit now carries `$mcp_response_truncated: true`, while `$mcp_response_bytes` still reports the full size.

- [#565](https://github.com/nuxt-modules/mcp-toolkit/pull/565) [`b8dc700`](https://github.com/nuxt-modules/mcp-toolkit/commit/b8dc70013fe62fec511a2b8f97e05fae8cd32358) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Serve Agent Skills over MCP (SEP-2640, `io.modelcontextprotocol/skills`) on both engines.

  Put each skill in its own directory under `server/mcp/skills/`, with a `SKILL.md` and any files it refers to. The folder is read at build time and bundled into the server, so it needs no filesystem at runtime; a skill that breaks the Agent Skills rules fails the build with `mcp.INVALID_SKILL`. To serve skills kept elsewhere in the repository, name their folders in the module options, such as `mcp: { skills: ['skills', '.agents/skills'] }`; they are inlined and watched the same way, after `server/mcp/skills/`.

  For skills that depend on the caller, return them from `skills` in `defineMcpServer` or `createMcpHandler`:

  ```ts
  export default defineMcpServer({
    skills: async (event) => {
      const org = await requireOrganization(event)
      return org.skills.map((skill) => ({
        path: `${org.slug}/${skill.slug}`,
        files: { 'SKILL.md': skill.body },
      }))
    },
  })
  ```

  The toolkit serves `skills/list`, `skills/get`, `resources/directory/read`, `sha256` digests and cache fields to `2026-07-28` clients, and every skill file as a `skill://` resource on both revisions. Frontmatter is parsed with `yaml` (YAML 1.2's core schema), which keeps values such as dates as written. `SKILLS_EXTENSION` is exported.

- [#566](https://github.com/nuxt-modules/mcp-toolkit/pull/566) [`b76867f`](https://github.com/nuxt-modules/mcp-toolkit/commit/b76867fc397a019dc9a57e850000fc653c6a83a1) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Expand `nitro-mcp-toolkit/testing` (re-exported from `@nuxtjs/mcp-toolkit/testing`) with catalog auditing, server-less Vercel AI SDK bridging, and single-tool testing helpers, and align `toolResult()` typing with `outputSchema`:

  - `auditMcpHandler(handler, options?)` audits an MCP handler's advertised catalog in memory: `tools/list` UTF-8 byte and estimated token budgets (`maxCatalogBytes`, `maxCatalogTokens`), missing or over-length tool descriptions (`maxDescriptionLength`, default `300`), undocumented parameters, missing behavioral `annotations`, missing root `type: "object"`, unreferenced `$defs`/`definitions`, optional live execution of JSON Schema `examples` and `_meta.inputExamples` (`executeExamples: 'read-only' | true`), and prompt tool-reference validation.
  - `toAiSdkTools(handler, options?)` bridges an in-memory `McpFetchHandler` directly into a Vercel AI SDK `ToolSet` (`generateText` / Evalite) without running an HTTP server or installing `@ai-sdk/mcp`.
  - `structuredOf<T>(result)` reads typed `structuredContent` from a tool result and throws a clear error when absent; `invokeMcpTool(tool, args?, options?)` runs one `defineMcpTool` definition through the real MCP pipeline in memory with optional `era`, `headers`, `url`, and per-request `context`.
  - `createMcpTestClient` now loads optional peer `@modelcontextprotocol/client` dynamically and throws an actionable install hint when it is missing, so the other testing helpers work without `@modelcontextprotocol/client` installed.
  - `toolResult()` and `McpToolResult<T>` now type-check `structuredContent` against a tool's `outputSchema` (allowing `isError: true` envelopes without `structuredContent`).

- [#547](https://github.com/nuxt-modules/mcp-toolkit/pull/547) [`0353426`](https://github.com/nuxt-modules/mcp-toolkit/commit/0353426f4cb8865a1c2f3af4d5196a0b4e786540) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A tool that throws an error other than an H3, Nitro, Nuxt or evlog error no longer sends its message to the client. The result is the toolkit's evlog error `mcp.TOOL_FAILED` (`The tool "<name>" failed on the server.`, with a why, a fix and a docs link), the original is logged with `console.error`, and observers still receive it. With `NODE_ENV=development` the message is sent as before. Throw evlog's `createError` for a message the model should read; evlog and H3 errors keep their message, status and details at any status.

  ```ts
  import { createError } from 'evlog'

  throw createError({
    status: 400,
    message: 'The denominator must not be zero.',
    fix: 'Ask the user for another value.',
  })
  ```

  A plain object returned without an `outputSchema` is now sent as `structuredContent` too. Tool results and error data are serialized as compact JSON instead of indented JSON. Arrays stay text only, since 2025 protocol revisions require `structuredContent` to be an object.

### Patch Changes

- [#559](https://github.com/nuxt-modules/mcp-toolkit/pull/559) [`ba31310`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba3131061ae2a241ed9fa4b52cb2e8d13f8c188a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - An endpoint that puts MCP fields on evlog's wide event now checks the installed `evlog` before it builds. With evlog older than 2.38.0, or not installed, the build stops with `mcp.UNSUPPORTED_EVLOG`, which names the installed version and the fix: upgrade `evlog`, or set `evlog: false` on the endpoint. Before, `nuxt prepare` passed and the bundler failed later with `"getRedactConfig" is not exported by "evlog/dist/toolkit.mjs"`.

- [#564](https://github.com/nuxt-modules/mcp-toolkit/pull/564) [`c8f04ea`](https://github.com/nuxt-modules/mcp-toolkit/commit/c8f04ea22eae454f0321414c3c4f05eb6d054fa9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `toolResult({ content: [], structuredContent })` now generates fallback JSON text when `structuredContent` is falsy (`0`, `false`, `""`, or `null`), including on `isError: true` results. Previously a truthiness check left `content` empty (or fell back to `"Tool execution failed"` on error results) for falsy structured values.

- [#550](https://github.com/nuxt-modules/mcp-toolkit/pull/550) [`bead913`](https://github.com/nuxt-modules/mcp-toolkit/commit/bead913463c9d0dcf847f642aca2d37fd049f2ca) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Tools whose `outputSchema` is not an object, such as `z.array(item)` or `z.number()`, now work. A primitive return is sent as `structuredContent` on every revision. On 2025 revisions, which only accept objects, the result reaches the client as `structuredContent: { result: value }` and the schema is advertised wrapped the same way, as the official MCP SDK does. Before, one such tool made `tools/list` fail for every 2025-era client on the default engine.

- [#558](https://github.com/nuxt-modules/mcp-toolkit/pull/558) [`e2c95cd`](https://github.com/nuxt-modules/mcp-toolkit/commit/e2c95cdb4fb1b47e92a19b5009826db3e6d6bb48) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Outside production, reading `event.node` on an MCP event that no Node.js request serves, such as one from `handler.fetch()` or `createMcpTestClient`, now logs a warning once. It names the replacements: H3 v1 helpers such as `getRequestURL(event)` and `getHeader(event, name)`, and on Nuxt 4 with Nitro 2 the event helpers of `nuxt/server`, read `event.node` and throw there. Read `event.url` and `event.req.headers` instead, and call `useRuntimeConfig()` without an event. `event.node` stays `undefined`, as before.

- [#559](https://github.com/nuxt-modules/mcp-toolkit/pull/559) [`ba31310`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba3131061ae2a241ed9fa4b52cb2e8d13f8c188a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `@opentelemetry/api` is now an optional peer (`^1.9.0`) instead of a dependency pinned to `>=1.9.0 <1.10.0`. On Vercel, the module registers `@vercel/otel` through the app's own copy of the API. Before, an app on `@opentelemetry/api` 1.10 got a second 1.9 copy, and spans it created itself, such as with `trace.getTracer()` in a tool, were silently dropped because API 1.10 does not read a tracer provider that 1.9 registered. `@vercel/otel` still ships with the toolkit, so Vercel tracing needs no install. Apps on API 1.10 see a pnpm peer warning from the OpenTelemetry SDK 2.x packages `@vercel/otel` uses, until it moves to SDK 3; tracing works.

- [#556](https://github.com/nuxt-modules/mcp-toolkit/pull/556) [`573a669`](https://github.com/nuxt-modules/mcp-toolkit/commit/573a6693d2baee10418c323593a07d2199fb9495) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Tools with an `outputSchema` now send the value the schema parsed instead of the raw handler return, in `structuredContent` and in the generated JSON text. A handler may leave out fields that have a `.default()`, as its types already allowed, and clients receive them filled in; transforms and pipes reach the client applied. Before, such a result went out without its default fields, and strict clients refused it against the advertised schema. `structuredContent` in a `toolResult()` envelope is replaced with the parsed value too; its `content` blocks are sent as written.

- [#554](https://github.com/nuxt-modules/mcp-toolkit/pull/554) [`ba9f2dd`](https://github.com/nuxt-modules/mcp-toolkit/commit/ba9f2dd1721ead1a66a745a2f3ace1df7c82cb89) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A definition whose `inputSchema`, `outputSchema` or `payloadSchema` is not a Standard Schema, such as a 0.x raw Zod shape `{ text: z.string() }`, now fails with `mcp.INVALID_DEFINITIONS`, naming the definition, its file and the field, and pointing to `z.object()`. Before, it failed with `TypeError: Cannot read properties of undefined (reading 'vendor')`, which named neither, and an event type with such a `payloadSchema` failed as soon as its file was imported.

- [#563](https://github.com/nuxt-modules/mcp-toolkit/pull/563) [`ed554a2`](https://github.com/nuxt-modules/mcp-toolkit/commit/ed554a273fe919839c112f118ea0d2f36fa45c95) Thanks [@HugoRCD](https://github.com/HugoRCD)! - - Shorten the default descriptions for the optional `context` (`intent: true`) and `llm_model` (`model: true`) arguments to concise 8–9 word prompts with neutral model examples, and stop injecting `llm_model` onto `send-feedback` (which still records client `_meta` models when present).
  - Coerce string prompt arguments for primitive schema fields (`number`, `integer`, `boolean`, and `null`) before Standard Schema validation in `defineMcpPrompt()`, so schemas using `z.number()` or `z.boolean()` work with spec-compliant MCP clients without `z.coerce.*`.
  - Accept `feedback: true` and `feedback: false` in `createMcpHandler()` and `defineMcpServer()`, matching `nuxt.config.ts`, `intent: true`, and `model: true`.

## 1.0.0-beta.1

### Major Changes

- [#513](https://github.com/nuxt-modules/mcp-toolkit/pull/513) [`df4fe37`](https://github.com/nuxt-modules/mcp-toolkit/commit/df4fe3772c1c7ad162e3901960ff0f38eea53787) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth `resource` is now optional under `mcp()` and in a server's `index.ts`: it defaults to the endpoint's route on the site's public origin. The origin comes from `NUXT_PUBLIC_SITE_URL`, `NUXT_SITE_URL` or `NITRO_PUBLIC_SITE_URL`, then on Vercel from `VERCEL_PROJECT_PRODUCTION_URL` in production and `VERCEL_BRANCH_URL` in previews, then `http://localhost:$PORT` in development. It is never read from the request's `Host` header. With none of these, the server refuses to start with `mcp.UNKNOWN_SITE_ORIGIN`. A path in `resource`, `issuer` or `jwt.jwks`, such as `'/mcp'`, resolves on the same origin. `createMcpHandler` still requires `resource`.

  ```ts
  export default defineMcpServer({
    oauth: { issuer: 'https://auth.example.com' },
  })
  ```

  The provider adapters no longer require `resource`, and `betterAuth()` takes no arguments for a Better Auth instance on the same site: the issuer defaults to the site origin and the key set to `/api/auth/jwks`. `issuer`, `basePath` and `jwks` override them.

  ```ts
  export default defineMcpServer({ oauth: betterAuth() })
  ```

  Breaking: `betterAuth()` now returns JWT options checked by the toolkit's own verifier (`at+jwt`, `exp`, `sub`, `azp`, audience, no `cnf`) instead of a `verify` callback that called `better-auth`, so `better-auth` is no longer a peer dependency. Its `issuer` and `jwks` are now optional. Any JWT whose `azp` claim is present but empty or not a string is refused.

- [#518](https://github.com/nuxt-modules/mcp-toolkit/pull/518) [`36ec326`](https://github.com/nuxt-modules/mcp-toolkit/commit/36ec326e2b3f679e44ec4ffdb27e3fc48032d071) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A handler's `oauth.metadata` is the protected-resource document it serves, with the resolved `resource`, the issuers in `authorization_servers` and the advertised `scopes_supported`. An authorization server in the same app, such as Better Auth, can read those values instead of computing them again:

  ```ts
  import { mcpAdmin } from 'nitro-mcp-toolkit/servers'

  const {
    resource,
    authorization_servers: [issuer],
    scopes_supported,
  } = mcpAdmin.oauth!.metadata
  ```

  Breaking: the fields of `McpProtectedResourceMetadata` are now `readonly`, and the document is frozen.

- [#519](https://github.com/nuxt-modules/mcp-toolkit/pull/519) [`107523c`](https://github.com/nuxt-modules/mcp-toolkit/commit/107523c0b5781281c5c54456a8dad09be01b4b7e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `betterAuth()` no longer advertises `offline_access` in the protected-resource metadata and the `401` challenge. The MCP specification says resource servers SHOULD NOT advertise it, because refresh tokens aren't a resource requirement; clients request it when the authorization server's metadata lists it. List `offline_access` in Better Auth's OAuth provider `scopes` so it keeps issuing refresh tokens:

  ```ts
  const { resource, scopes_supported = [] } = mcpAdmin.oauth!.metadata

  mcp({ resource, scopes: ['offline_access', ...scopes_supported] })
  ```

  Pass `extraScopes: ['offline_access']` to `betterAuth()` to keep the previous behavior.

- [#506](https://github.com/nuxt-modules/mcp-toolkit/pull/506) [`987085e`](https://github.com/nuxt-modules/mcp-toolkit/commit/987085e250c95ff35f1c1b3223d4c7d4bea6efc3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth takes plain options everywhere. `defineMcpServer({ oauth })`, `createMcpHandler({ oauth })` and `mcp({ oauth })` accept `{ resource, issuer }` directly, and the provider adapters (`betterAuth`, `clerk`, `okta`, `workos`) return those options instead of a prepared server. Pass `serviceTokens` to an adapter instead of spreading it into `createMcpOAuth()`. `createMcpOAuth` remains for code that needs the server before a handler exists.

  ```ts
  export default defineMcpServer({
    oauth: { resource: 'https://example.com/mcp', issuer: 'https://auth.example.com' },
  })
  ```

  JWT verification and `jose` now ship as a separate chunk that loads on the first token a server verifies, so a server without OAuth never loads them.

  Breaking renames:

  - `authorizationServers`, `authorizationServer` and `jwt.issuer` are replaced by one `issuer` (a string, or an array when several issuers sign tokens). The first issuer is advertised to older clients through `/.well-known/oauth-authorization-server`.
  - `scopesSupported` is removed. The endpoint advertises every scope its tools, resources and prompts declare, in the protected-resource metadata and the `401` challenge. `extraScopes` adds to that list, and `scopes` replaces it. `betterAuth()` adds `offline_access` and `clerk()` adds `openid`, `profile` and `email` by default.

  A handler's `oauth.scopes` maps each advertised or declared scope to the names of the definitions that require it, so a consent page can show what a scope unlocks without a hand-kept list.

  A handler created with `oauth` types `handler.oauth` as present, and `authorizationServerHandler` always exists, answering `404` when there is nothing to proxy, so a composed route mounts `handler.oauth.metadataHandler` without non-null assertions.

  `jwt.jwks` is now optional: without it, the key set is read from the `jwks_uri` in the issuer's RFC 8414 metadata, falling back to OpenID discovery, and the metadata must name the same issuer. JWT verification is the default unless only `verify` is set. Module options refuse `verify` and `serviceTokens`, which run at request time; configure them in the server's `index.ts`.

### Minor Changes

- [#504](https://github.com/nuxt-modules/mcp-toolkit/pull/504) [`f09eb39`](https://github.com/nuxt-modules/mcp-toolkit/commit/f09eb397ea7f3025a18414735c628fd7206da803) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add agent intent. Set `intent: true` on a server (`mcp: { intent: true }` in Nuxt, `mcp({ intent: true })` on Nitro, or on `defineMcpServer` and `createMcpHandler`) and every tool advertises an optional `context` argument asking the agent why it is calling the tool. The argument is removed before the tool's input schema validates the call, so strict schemas keep accepting it and handlers never see it, on both engines. Observers receive the text as `operation.intent`, scrubbed of credentials and personal data and cut to 2048 characters; evlog records it as `mcp.tool.intent` on the wide event and OpenTelemetry spans as the `mcp.tool.intent` attribute. `intent: { description }` changes what agents read. Tools that declare their own `context` argument, or whose input schema is a union or `$ref`, are skipped with a warning.

  Observers also receive each definition's `description`. Feedback reports are now scrubbed of credential values, URL credentials, phone numbers, IPv4 addresses, card numbers and US Social Security numbers, in addition to tokens and emails.

- [#509](https://github.com/nuxt-modules/mcp-toolkit/pull/509) [`f899373`](https://github.com/nuxt-modules/mcp-toolkit/commit/f899373fc59cc9252b53b14aeb3763c6a505875d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The endpoint's extensions file is now `<dir>/extensions.ts`, and its helper `defineMcpExtensions`, matching the MCP specification's name for protocol extensions:

  ```ts
  // server/mcp/extensions.ts
  import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

  export default defineMcpExtensions([mcpTasks({ max: 100 })])
  ```

  `plugins.ts` and `defineMcpPlugins` keep working; `defineMcpPlugins` is deprecated. A directory with both an `extensions.ts` and a `plugins.ts` fails the build with `mcp.DUPLICATE_SERVER_FILE`.

- [#502](https://github.com/nuxt-modules/mcp-toolkit/pull/502) [`6225683`](https://github.com/nuxt-modules/mcp-toolkit/commit/622568386c4f94f32d6ee2ba1352bcf01f2d53b6) Thanks [@github-actions](https://github.com/apps/github-actions)! - Add experimental MCP Events (SEP-3415) with webhook and poll delivery, on both the h3-mcp and SDK engines. Define an event type with `defineMcpEvent({ name, inputSchema, payloadSchema, authorize, scopes, match, check })` in `server/mcp/events/`, or pass it to `createMcpHandler({ events })`; event types always state their `name`.

  With `eventsOptions: { webhook: true }`, clients subscribe with `events/subscribe` and a callback URL, and `definition.emit({ eventId, data })` sends a signed Standard Webhooks POST to every subscriber whose arguments `match`. The toolkit requires an authenticated caller, verifies the callback with a challenge, and stores subscriptions with a TTL (in memory, or any unstorage mount through `webhook.storage`). A failed delivery is kept and retried 1, 4 and 10 minutes later by `handler.retryEvents()`, which the module runs from a Nitro scheduled task every minute; `webhook.retryCron` changes the schedule or turns it off. Give an event type a `check` function to also serve `events/poll`, and to let webhook subscribers replay from a cursor: pass `emit({ eventId, cursor, data })` the position after each occurrence, and each delivery carries a cursor that never passes an undelivered occurrence.

  Subscriptions that no longer hold receive a signed `terminated` envelope and are deleted: `retryEvents()` ends those to removed event types or incompatibly changed schemas, and `definition.terminate({ principal, match })` ends a principal's subscriptions when access is revoked.

  `eventsOptions.chatgpt`, on by default, speaks the draft dialect ChatGPT reads: a top-level `capabilities.events`, `webhook-id` equal to the `eventId`, and the draft's error codes, `-32011` to `-32015`. Subscribers' webhook secrets are redacted from the observers' `message` hook. Polls reach observers, hooks and tracing as operations with `kind: 'event'`; webhook deliveries reach the observer's `delivery` callback and the `mcp:event:delivery` hook.

- [#520](https://github.com/nuxt-modules/mcp-toolkit/pull/520) [`7346749`](https://github.com/nuxt-modules/mcp-toolkit/commit/734674929a4bbc4eb0b38c01888379e454f8a791) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Record which model made each tool call. With `model: true` on `mcp()`, Nuxt's `mcp` options, `defineMcpServer` or `createMcpHandler`, every tool, the feedback tool included, advertises an optional `llm_model` argument that is removed before validation and never reaches the handler. Observers read `operation.model` as `{ name, source }`, and feedback reports carry `model`. A model the client sends in `_meta`, as Codex does, is read even without the option and wins over the argument. Blank values and `unknown` are dropped. evlog and the built-in spans record `mcp.client.model`, and the PostHog observer sends `$mcp_llm_model` and `$mcp_llm_model_source`, which fill PostHog's model views.

- [#510](https://github.com/nuxt-modules/mcp-toolkit/pull/510) [`89f3273`](https://github.com/nuxt-modules/mcp-toolkit/commit/89f32739dec7edd115c2ba11978e874c2378e486) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add a PostHog MCP Analytics observer. `posthog(client)` from `nitro-mcp-toolkit/posthog` (`@nuxtjs/mcp-toolkit/posthog`) takes the `posthog-node` 6 client your app already creates and sends `$mcp_tool_call` for each tool call, `$exception` for each tool that throws, and `$mcp_feedback` for each agent feedback report, in the schema PostHog's MCP Analytics dashboards read. Add it to `observers` in a server's `index.ts` or `createMcpHandler`. Tool arguments and results are never sent; agent intent, error messages and feedback text are scrubbed of credentials and personal data. Anonymous calls create no person profile; return a person from `identify` to attribute calls to your users. Set `flush: true` on serverless and edge runtimes to flush through `event.waitUntil`.

  Observers' request info now carries the server `version`.

- [#515](https://github.com/nuxt-modules/mcp-toolkit/pull/515) [`5f92295`](https://github.com/nuxt-modules/mcp-toolkit/commit/5f92295357ede3bbfad6a2b3df7b73243483fb13) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The PostHog observer now also sends `$mcp_tools_list` with the listed tool names, `$mcp_resource_read` with the scrubbed resource URI (never the body), and `$mcp_initialize` when a 2025-revision client connects, so PostHog's "MCP clients" insight and its listed-but-never-called query work. `posthog(client, { payloads: true })` sends each tool call's arguments as `$mcp_parameters` and its result as `$mcp_response`, after PostHog's redaction: credential keys are replaced, strings are scrubbed, media is replaced with placeholders, and each event stays under 100 KB.

  Observers can define a `message` hook, which receives every JSON-RPC message an endpoint answered, with its params, its result or error, and its legacy session.

- [#507](https://github.com/nuxt-modules/mcp-toolkit/pull/507) [`168d00d`](https://github.com/nuxt-modules/mcp-toolkit/commit/168d00d62a6ffa93913e8da4b170a58676568108) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Protocol extensions now run on both engines. `defineMcpExtension` describes an extension once (its `id`, advertised `settings`, JSON-RPC `methods` and claimed `resultType`s), and both the default engine and the SDK engine serve it. Install extensions from `<dir>/extensions.ts`, or with the new `extensions` option of `createMcpHandler`.

  The tasks extension (SEP-2663) is built in on this contract, so it no longer needs `h3-mcp/tasks`:

  ```ts
  // server/mcp/extensions.ts
  import { defineMcpExtensions, mcpTasks } from 'nitro-mcp-toolkit'

  export default defineMcpExtensions([mcpTasks({ max: 100 })])
  ```

  A tool answers with `mcpTask(event, { run })` after checking `canCreateTask(event)`; clients poll `tasks/get`, answer `task.requestInput` with `tasks/update`, and cancel with `tasks/cancel`. `hasClientExtension` and `requireClientExtension` check a client's declared extensions. Task status notifications are not sent yet.

  An extensions file on an SDK endpoint no longer fails the build: toolkit extensions run there, and an h3-mcp plugin (such as `mcpUi()`) is refused with `mcp.UNSUPPORTED_BY_ENGINE` when the handler is created.

- [#507](https://github.com/nuxt-modules/mcp-toolkit/pull/507) [`168d00d`](https://github.com/nuxt-modules/mcp-toolkit/commit/168d00d62a6ffa93913e8da4b170a58676568108) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The SDK engine (`engine: 'sdk'`) now serves legacy sessions and `era: 'legacy'`, which it used to refuse with `mcp.UNSUPPORTED_BY_ENGINE`. Sessions answer as they do on the default engine: `initialize` opens one and returns its `MCP-Session-Id`, later requests without it get HTTP `400`, an unknown ID gets `404`, `DELETE` ends it, `maxSessions` caps them (1,000 with `session: true`), and `event.context.mcp.sessionId` is set on legacy requests. Each request in a session still reaches its handlers with its own event. An `era: 'legacy'` endpoint refuses 2026-07-28 requests with HTTP `400`. Extension plugins remain h3-mcp only.

### Patch Changes

- [#501](https://github.com/nuxt-modules/mcp-toolkit/pull/501) [`66685eb`](https://github.com/nuxt-modules/mcp-toolkit/commit/66685eb1d9cba60589078cf1f5b2327dcbc11751) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The `mcp:auth` hook and an observer's `auth` callback now report every authentication decision. A request with no credential or a malformed one is reported as a denied `authenticate` decision with no `scheme`, a static `auth.tokens` match as a granted one, and an OAuth token that verifies without a `sub` on an endpoint with `authorize` as denied, matching the `401` it receives. Before, these requests reached `mcp:request:end` as `unauthenticated` or succeeded without any `mcp:auth` event.

- [#514](https://github.com/nuxt-modules/mcp-toolkit/pull/514) [`6e2ef94`](https://github.com/nuxt-modules/mcp-toolkit/commit/6e2ef946438b88ab9038baab95232a0ed455a260) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Named imports from `nitro-mcp-toolkit/servers`, such as `import { adminMcp } from 'nitro-mcp-toolkit/servers'`, now typecheck in Nuxt server code. The module adds the generated declaration of every endpoint to Nuxt's server types, which previously never included it. `mcp()` also returns its endpoint's `exportName`.

- [#503](https://github.com/nuxt-modules/mcp-toolkit/pull/503) [`ea76961`](https://github.com/nuxt-modules/mcp-toolkit/commit/ea76961f80d300075ac704c85493633d3cc45141) Thanks [@HugoRCD](https://github.com/HugoRCD)! - On an OAuth endpoint, a modern call refused for a missing scope now returns HTTP `403` with the `insufficient_scope` challenge even when the request carries a progress token. Before, the answer was streamed and the refusal arrived inside a `200`, so clients could not step up.

  When the authorization server's key set cannot be fetched or read, OAuth endpoints answer `503` instead of `401`, so clients no longer loop back to sign-in during an outage.

  A refused token now gets `error="invalid_token"` and an `error_description` naming the failed check on its `401` challenge, and the `mcp:auth` decision carries the same `reason`, such as `expired` or `audience_mismatch`. evlog records it as `mcp.auth.reason`.

  OAuth configured in a server's `index.ts` now gets the `/.well-known/oauth-authorization-server` route for older clients, as `oauth` in module options already did. The module leaves the route to the app when it has its own route file there, and does not proxy an issuer whose metadata is that same root route.

- [#521](https://github.com/nuxt-modules/mcp-toolkit/pull/521) [`0f0896f`](https://github.com/nuxt-modules/mcp-toolkit/commit/0f0896fa3f6999640aa4c33a5f17d7bf95efb61a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The PostHog observer now sends `$mcp_client_name` and `$mcp_client_version` on every event of a legacy session, not only on `$mcp_initialize`, so PostHog's Harness column and client breakdowns recognise 2025-revision clients. The observer remembers each session's client from its handshake, for up to 1,000 sessions per server instance; a request that reaches an instance which did not see the handshake still arrives without a client.

- [#511](https://github.com/nuxt-modules/mcp-toolkit/pull/511) [`efe5dcc`](https://github.com/nuxt-modules/mcp-toolkit/commit/efe5dcce7ac31a1a7c5d6e929f07fa8e0abc78a0) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The experimental SDK engine no longer advertises protocol extensions, such as `mcpTasks()`, to 2025-era clients in `initialize`. Their methods are served only on the 2026-07-28 revision, so those clients were offered an extension they could not call. This matches the default h3-mcp engine.

## 1.0.0-beta.0

### Major Changes

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Keep file-discovered endpoints when authentication needs runtime configuration. Set `auth` to a server-only file default-exporting `defineMcpAuth()` options; callbacks read private credentials at request time instead of embedding them in generated configuration. Missing files and invalid exports refuse access.

  Nitro 2 consumers now tree-shake the toolkit's own MCP engine, H3 v2 and JWT dependencies while preserving the host's H3 v1 runtime. When neither the endpoint nor the application uses OAuth/JWT helpers, deployment output omits `jose`; configured OAuth continues to verify JWT access tokens.

  Infer literal and enum output fields in `defineMcpTool()` callbacks without return-type annotations or `satisfies`. Typed output remains validated, including array fields and explicit protocol results.

- [#422](https://github.com/nuxt-modules/mcp-toolkit/pull/422) [`099e070`](https://github.com/nuxt-modules/mcp-toolkit/commit/099e070cf179c9afc3447ebf9490beaff00eeb18) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Public types no longer follow the protocol engine's shapes. `McpRequestContext`, `McpAuthOptions`, `McpAuthCredentials`, `McpOriginOptions`, `McpSessionOptions` and `McpLimitsOptions` are now the toolkit's own interfaces, with the same fields as before, and `McpLogLevel` types the request's log level.

  Definitions returned by `defineMcpTool`, `defineMcpResource` and `defineMcpPrompt` no longer have a `build` method. Spreading a definition still works.

  `McpOAuth` no longer exposes `resource`, `resourceMetadataUrl`, `metadata` or `challengeScope`. Serve the metadata document with `oauth.metadataHandler(event)`, which now also accepts a Nitro 2 event, and read the challenge URL from `oauth.auth.resourceMetadataUrl`.

  Extension plugins (`McpExtensionPlugin`, `defineMcpPlugins`, `<dir>/plugins.ts` and the `{ extensionPlugins }` argument) are now documented as experimental. They expose the engine's plugin contract and may change in any release.

- [#442](https://github.com/nuxt-modules/mcp-toolkit/pull/442) [`1a6d688`](https://github.com/nuxt-modules/mcp-toolkit/commit/1a6d6887112ee0e2ba13f46bb191f00d95d38fde) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Observe every MCP request, definition call and authentication decision, the same way on the h3-mcp and SDK engines. Pass `observers` to `createMcpHandler` or `defineMcpServer`, or listen to the new Nitro hooks `mcp:request`, `mcp:request:end`, `mcp:operation`, `mcp:operation:end` and `mcp:auth` next to `mcp:tool:called`. Each operation ends with an outcome (`success`, `tool_error`, `error`, `refused`, `cancelled` or `input_required`), its duration, and the error the handler actually threw.

  Two observers ship as subpaths with optional peer dependencies:

  - `nitro-mcp-toolkit/evlog` and `@nuxtjs/mcp-toolkit/evlog` (evlog 2.38 or later) put MCP fields on evlog's wide event, so `useLogger(event)` in a tool writes to the same event. In Nuxt it turns on when `evlog/nuxt` is installed (`mcp: { evlog: false }` opts out); in Nitro, use `mcp({ evlog: true })`.
  - `nitro-mcp-toolkit/otel` and `@nuxtjs/mcp-toolkit/otel` record OpenTelemetry spans named after the MCP semantic conventions and continue the client's trace.

  Breaking: the `onToolCall` handler option is removed. Use `observers`, or the `mcp:operation:end` hook. An error a hook listener or observer throws is now logged and no longer reaches the client.

- [#399](https://github.com/nuxt-modules/mcp-toolkit/pull/399) [`3754233`](https://github.com/nuxt-modules/mcp-toolkit/commit/375423358d8e84b9a5a6135d961d0a4e94ef6219) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add Nitro 2 support through `nitro-mcp-toolkit/module/nitro2`, sharing the definition API and engine with Nitro 3. The adapter preserves middleware context, headers, request bodies, notifications, and disconnect cancellation. Requires Nitro 2.13.4+ and Node 20.19+.

  H3 v2 is now an internal dependency rather than a peer, so Nitro 2 applications can retain H3 v1. The Nitro 3 module entrypoint remains `nitro-mcp-toolkit/module`.

  Move the toolkit's request notifier to `event.context.mcp.notifier` to preserve the engine's callable `notify` function and fix progress/logging. Replace calls such as `event.context.mcp.notify.toolsChanged()` with `event.context.mcp.notifier.toolsChanged()`. `handler.notify` is unchanged.

  This is the Nitro transport step of the staged 1.0 migration. Beta publishing follows the reviewed version PR on `v1`.

- [#421](https://github.com/nuxt-modules/mcp-toolkit/pull/421) [`55573f5`](https://github.com/nuxt-modules/mcp-toolkit/commit/55573f5d30440da9f810122b6cf8430aab6b1974) Thanks [@HugoRCD](https://github.com/HugoRCD)! - OAuth endpoints send the challenges the MCP authorization specification describes. The `401` challenge names `scopesSupported` in its `scope` parameter, and a call refused for a missing scope on the modern revision returns HTTP `403` with `WWW-Authenticate: Bearer error="insufficient_scope"`, the scopes needed and `resource_metadata`, so clients can request more access.

  `createMcpOAuth` accepts `serviceTokens`: static bearer tokens for callers that cannot sign in, such as agents or scheduled jobs. Each token is read at request time and sets fixed claims, so `scopes` and `authorize` apply to it.

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configure each discovered endpoint from an optional `index.ts` beside its tools, resources and prompts. Default-export `defineMcpServer({ name, instructions, auth })` to keep metadata and runtime authentication out of framework configuration. Module options retain routing, directory selection and OAuth metadata; the index overrides other defaults. The first root containing an index wins across layers. Ambiguous files, invalid exports and conflicting authentication refuse requests. New and removed indexes trigger development rebuilds. Nuxt installation links and `llms.txt` use the discovered public server metadata.

- [#415](https://github.com/nuxt-modules/mcp-toolkit/pull/415) [`7bba801`](https://github.com/nuxt-modules/mcp-toolkit/commit/7bba80159c599f388b413c981a509532ba46ff46) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configure OAuth and request-time access policies in `server/mcp/index.ts`. Provider adapters prepare authentication and the module serves protected-resource discovery automatically.

  Add a Better Auth JWT access-token adapter and a Clerk backend-client integration for JWT and opaque OAuth tokens. Nuxt exposes the provider adapters through `@nuxtjs/mcp-toolkit/oauth/*`. Proof-bound tokens are rejected by the bearer-only verifier.

- [#402](https://github.com/nuxt-modules/mcp-toolkit/pull/402) [`0e06149`](https://github.com/nuxt-modules/mcp-toolkit/commit/0e06149a4ca2d1a3964c73d4ef5cbf51667c0e95) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add framework integration APIs for the 1.0 beta. Overlay definition directories with `dir: ['server/mcp', 'layers/base/server/mcp']`, where the first matching relative file wins. Import generated definitions and plugin arrays through `include.tools`, `include.resources`, `include.prompts`, and `include.plugins`.

  Tools, resources, templates, and prompts preserve custom `_meta` for client extensions. Framework adapters can pass request context by reference with `handler.fetch(request, context)`. Module options also expose serializable `session`, `logging`, and request `limits`. Errors thrown with H3 v1 or v2, including Nuxt's `createError`, keep their status and `data` in tool results. Other errors, such as failed `$fetch` calls, report only their message, so an upstream response body never reaches the client.

- [#420](https://github.com/nuxt-modules/mcp-toolkit/pull/420) [`7304fcf`](https://github.com/nuxt-modules/mcp-toolkit/commit/7304fcf61b83179dbc0367c4893e274b4e148ce9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The public API no longer re-exports engine types under h3-mcp's names. Import the toolkit's names instead: `McpAuthOptions`, `McpAuthCredentials`, `McpAuthScheme`, `McpCacheHints`, `McpEra`, `McpExtensionPlugin`, `McpOriginOptions` and `McpHandlerSetup` replace `AuthOptions`, `AuthCredentials`, `AuthScheme`, `CacheHints`, `Era`, `ExtensionPlugin`, `OriginOptions` and `PluginOptions`. `McpRequestContext` types `event.context.mcp`, and `McpSessionOptions` and `McpLimitsOptions` type the `session` and `limits` options. MCP spec types such as `CallToolResult` and `Icon` are unchanged.

  `McpHandlerOptions` now lists its options explicitly instead of accepting every h3-mcp handler option. The engine callbacks `onListen`, `onStream`, `onCancelled`, `onProgress`, `onLogLevelSet`, `onSubscribe` and `onUnsubscribe`, and the `cache`, `extensions`, `subscriptions` and `echoServerInfo` options, are no longer accepted. Use `handler.notify` to push list-changed and resource-updated events.

- [#398](https://github.com/nuxt-modules/mcp-toolkit/pull/398) [`4e1952d`](https://github.com/nuxt-modules/mcp-toolkit/commit/4e1952de48b97098d0b00419180df4f7790939bf) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Start the 1.0 beta release track for both toolkits. Install `@nuxtjs/mcp-toolkit@beta` or `nitro-mcp-toolkit@beta` to test reviewed 1.0 changes; stable 0.x releases remain on `latest`.

- [#454](https://github.com/nuxt-modules/mcp-toolkit/pull/454) [`1ea1c53`](https://github.com/nuxt-modules/mcp-toolkit/commit/1ea1c5354f789eb17403ab24fa46a7745cc6605c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Trace MCP servers with no setup. Every endpoint now writes one OpenTelemetry server span per MCP message, such as `tools/call refund` or `tools/list`, to the tracer provider your app registers, and records nothing when there is none. Spans join the request's trace, link the client's `traceparent` from `_meta`, and carry the attributes Vercel's MCP observability groups by: outcome, client name, route, and authentication outcome. Raw user agents and requests refused by authentication are never recorded.

  Deploying to Vercel needs no code: on the `vercel` preset, the module registers `@vercel/otel` at startup unless your app already registered a provider. Add a sampling rule for your MCP route under **Settings > Tracing** in the Vercel project. `registerVercelOTel()` from `nitro-mcp-toolkit/vercel` and `@nuxtjs/mcp-toolkit/vercel` registers it by hand.

  Configure spans with the `tracing` option: `{ route, captureArguments, captureResult }` records more, and `false` turns them off.

  Breaking: `otel()` is no longer an observer. Pass its result as `tracing` instead of in `observers`. `@opentelemetry/api` is now a dependency instead of an optional peer.

### Minor Changes

- [#446](https://github.com/nuxt-modules/mcp-toolkit/pull/446) [`96931ea`](https://github.com/nuxt-modules/mcp-toolkit/commit/96931ea9aa09903619f271ba9c15066718a656e8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add agent feedback. Set `feedback: true` on a server to give agents a `send-feedback` tool for reporting a capability no tool provides, a broken or confusing tool, or something that worked well. Unexpected tool errors point agents at it. Each report is logged and passed to the new `mcp:feedback` Nitro hook and to observers' `feedback` hook, with the server, client, OAuth subject, session and trace ID added.

  Send reports to a webhook with `feedback: { webhook: { url: { env: 'FEEDBACK_WEBHOOK_URL' } } }`; the URL and headers are read from the environment when a report arrives. For one server or `createMcpHandler`, `feedback()` from `nitro-mcp-toolkit/feedback` (`@nuxtjs/mcp-toolkit/feedback`) also takes your own `send` destinations, and `sentry(Sentry)` sends reports to Sentry User Feedback through your app's Sentry SDK. Free text is scrubbed of tokens and emails, and a loop guard accepts at most 60 reports per minute per server instance.

- [#470](https://github.com/nuxt-modules/mcp-toolkit/pull/470) [`cc56898`](https://github.com/nuxt-modules/mcp-toolkit/commit/cc5689878841219f82a9471f4865a45be6f32e5d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Name more MCP clients on `vercel.rpc.client.name`, matching Vercel's `mcp-handler`. OpenCode, Perplexity, Devin and omp join the client vocabulary, and `http-library` is replaced by the SDK or runtime that made the request (`ai-sdk`, `node`, `python`, `go`, `bun`, `deno`, `zig`, `curl` or `java`).

- [#490](https://github.com/nuxt-modules/mcp-toolkit/pull/490) [`bc471a6`](https://github.com/nuxt-modules/mcp-toolkit/commit/bc471a64df76cde11ce0223fdca30bc4e71428f3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Configuration errors now carry a stable id. Each message ends with a `Fix:` line and a link to its section of the errors reference, and the error has `id`, `fix` and `link` properties. Errors that were `TypeError` or `RangeError` are now plain `Error`s.

- [#493](https://github.com/nuxt-modules/mcp-toolkit/pull/493) [`2cb04c1`](https://github.com/nuxt-modules/mcp-toolkit/commit/2cb04c1eb20876c8efbb12e60fed08c4b38a5911) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Engines now declare the options they cannot serve in `supports` (`plugins`, `sessions`, `legacyOnly`), and `createMcpHandler` refuses those options with `mcp.UNSUPPORTED_BY_ENGINE` before the engine is created. A custom engine built with `defineMcpEngine` gets the same check by setting a feature to `false`; leaving it out keeps it supported. The error message now names the engine and every refused option, such as `The sdk engine does not support legacy sessions.` The new `McpEngineSupport` type describes the field.

- [#458](https://github.com/nuxt-modules/mcp-toolkit/pull/458) [`62c1e29`](https://github.com/nuxt-modules/mcp-toolkit/commit/62c1e2934f6b26d911295fa2c71fea7eea61eb65) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The h3-mcp and SDK engines now answer unknown tools, resources and prompts, and tool results that break their `outputSchema`, with the same error and HTTP status.

  A result that breaks a tool's `outputSchema` is now checked by the toolkit before either engine sees it. It answers `-32603` (HTTP `500` on the modern revision), the error id `mcp.OUTPUT_SCHEMA_MISMATCH`, and a message listing each failing field. Observers report it as an `error` instead of a `success`. Previously h3-mcp answered `-32602` and the SDK engine `-32603`.

  On the SDK engine, an unknown tool, resource or prompt now answers like h3-mcp: `Tool not found`, `Resource not found` with the `uri` in `data`, or `Prompt not found`, with HTTP `400` on the modern revision. A resource or prompt that fails internally answers HTTP `500`.

  A resource that throws a 4xx error answers `-32002` to 2025-era clients, as that revision asks, and `-32602` to `2026-07-28` clients.

- [#439](https://github.com/nuxt-modules/mcp-toolkit/pull/439) [`6d387b2`](https://github.com/nuxt-modules/mcp-toolkit/commit/6d387b221cd747f6bae87bbe1bfc7a4b2b8318a8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Choose the protocol engine an endpoint runs on. h3-mcp stays the default; an experimental engine on the official MCP TypeScript SDK is available from `nitro-mcp-toolkit/engines/sdk` and needs `@modelcontextprotocol/server` installed.

  ```ts
  import { createMcpHandler } from 'nitro-mcp-toolkit/engines/sdk'

  export default createMcpHandler({ tools })
  ```

  File-discovered endpoints take `engine: 'sdk'` in `mcp()` options, or in the Nuxt `mcp` config. Either way the app bundles only the SDK, not h3-mcp's handler. Definitions, authentication, OAuth, scopes, `X-MCP-Tools`, `handler.notify` and the multi-round-trip helpers behave the same on both engines. The SDK engine refuses legacy sessions, `era: 'legacy'` and extension plugins when the handler is created. It acknowledges a batched cancellation that h3-mcp answers with HTTP 400: the SDK serves every request on its own instance, so a cancellation never reaches another caller's request.

  Plugins belong to the engine they were written for: with `{ engine, plugins }` on the root `createMcpHandler` they are typed by that engine, and `{ extensionPlugins }` keeps installing h3-mcp plugins. A `plugins.ts` file on an SDK endpoint fails the build. `defineMcpEngine` and the `McpEngine` and `McpCatalog*` types let a third-party engine serve the same catalog; they are experimental.

- [#481](https://github.com/nuxt-modules/mcp-toolkit/pull/481) [`7f294ef`](https://github.com/nuxt-modules/mcp-toolkit/commit/7f294efa2bf8b3cd5c93dc2fbef08eaf2fa47a47) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Define the toolkit's own errors with an evlog error catalog. The `mcp.*` errors documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors keep their JSON-RPC codes, HTTP statuses, messages and `data`. In an app that uses evlog 2.39 or later, they register next to the app's own catalogs: `findErrorDefinition('mcp.INSUFFICIENT_SCOPE')` and `listErrorDefinitions()` from `evlog/catalog` return them. evlog stays an optional peer dependency; the catalog code the toolkit needs is bundled.

- [#455](https://github.com/nuxt-modules/mcp-toolkit/pull/455) [`ecdebac`](https://github.com/nuxt-modules/mcp-toolkit/commit/ecdebac6ff3aade188c2a82748717bf6ddcef368) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `handler.server` exposes what an endpoint advertises to clients: `name`, `version`, and `title`, `description`, `icons` and `websiteUrl` when set, after defaults and the server file are applied. Read it from any handler, including one imported from `nitro-mcp-toolkit/servers`:

  ```ts
  import { mcp } from 'nitro-mcp-toolkit/servers'

  export default defineHandler(() => mcp.server.name)
  ```

  `mcp()` returns its `handlerId` alongside the Nitro module, and no longer generates the internal `#mcp-config:<route>` module. In `@nuxtjs/mcp-toolkit`, the `llms.txt` section now lists every configured server instead of only the default one, and each server's documentation link is titled after the server.

- [#476](https://github.com/nuxt-modules/mcp-toolkit/pull/476) [`06db475`](https://github.com/nuxt-modules/mcp-toolkit/commit/06db4756cd00ee20c52add36f40548528d1e9fda) Thanks [@HugoRCD](https://github.com/HugoRCD)! - A new experimental `discovery` option lets MCP clients find your servers from your domain. Each server that sets it gets an MCP Server Card (SEP-2127) at `<route>/server-card` and is listed in an AI Catalog at `/.well-known/ai-catalog.json`. In Nuxt, set it once at the top level and opt a server out with `discovery: false`:

  ```ts
  export default defineNuxtConfig({
    mcp: {
      discovery: true,
      servers: { default: {}, admin: { discovery: false } },
    },
  })
  ```

  The card holds the server's identity and URL, derived from its `name`, `version`, `title`, `description`, `icons` and `websiteUrl` and from the request's host. It never lists tools, resources or prompts. With `nitro-mcp-toolkit`, pass `discovery: true` to each `mcp()`, or serve the documents yourself with `mcpServerCardHandler` and `mcpAiCatalogHandler` from `nitro-mcp-toolkit/install`.

- [#462](https://github.com/nuxt-modules/mcp-toolkit/pull/462) [`d409ad9`](https://github.com/nuxt-modules/mcp-toolkit/commit/d409ad9f0408213c2f2364b45611d15f7b49b55d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `mcp()` now puts MCP fields on evlog's wide event whenever evlog's Nitro module is installed, as the Nuxt module already did. Module order does not matter. Set `evlog: false` to leave them out, or pass `{ arguments, result }` to capture more.

  ```ts
  import evlog from 'evlog/nitro/v3'
  import { defineConfig } from 'nitro'
  import mcp from 'nitro-mcp-toolkit/module'

  export default defineConfig({
    modules: [evlog(), mcp()],
  })
  ```

- [#469](https://github.com/nuxt-modules/mcp-toolkit/pull/469) [`7ad115a`](https://github.com/nuxt-modules/mcp-toolkit/commit/7ad115ae99a1e435fbb0924dc01f6569de569f2a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `mcp()` now skips static builds itself. On a static preset, or with `nuxt generate`, it logs `/mcp is not served: a static build has no server` and mounts neither the MCP route nor its OAuth metadata routes, so a static deploy no longer ships an endpoint that cannot run. Imports of `nitro-mcp-toolkit/servers` keep resolving.

  The Nuxt module relies on this check instead of its own. It also stops adding the endpoint to `llms.txt` and mounting install links for a static build.

- [#473](https://github.com/nuxt-modules/mcp-toolkit/pull/473) [`59974d6`](https://github.com/nuxt-modules/mcp-toolkit/commit/59974d62b46298244ff45e7a11f0fd339fb6714e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Servers without a `name` or `version` now take them from the app's `package.json` at build time, on Nitro 2, Nitro 3 and Nuxt alike. The scope is dropped (`@acme/shop` is advertised as `shop`), and when an app serves several endpoints each adds its route without the `mcp` segments, so `/admin/mcp` or the Nuxt server `admin` becomes `shop-admin`. A missing or starter name (`nuxt-app`, `nitro-app`) falls back to `nitro-mcp-server`, which replaces Nuxt's former `nuxt-mcp-server` default; `createMcpHandler` keeps `nitro-mcp-server`. The name reaches clients, llms.txt and install links, so set `name` to advertise something else.

- [#453](https://github.com/nuxt-modules/mcp-toolkit/pull/453) [`29ad587`](https://github.com/nuxt-modules/mcp-toolkit/commit/29ad587df4bb5caa407cd3287ef26a11392efdcb) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `createMcpHandler` now serves Nitro 2 routes as well as Nitro 3 ones. The handler accepts an H3 v1 event directly, aborts the request when the client disconnects, and stops reading an event stream nobody listens to. A hand-written Nitro 2 route can `export default createMcpHandler({ tools })`, and a handler imported from `nitro-mcp-toolkit/servers` can be mounted as a Nitro 2 route.

  `@nuxtjs/mcp-toolkit/server` no longer wraps `createMcpHandler`: it re-exports the one from `nitro-mcp-toolkit`, so `McpHandler` is the same type in both packages. The handler keeps `fetch`, `oauth`, `definitions` and `notify`.

- [#456](https://github.com/nuxt-modules/mcp-toolkit/pull/456) [`fc57550`](https://github.com/nuxt-modules/mcp-toolkit/commit/fc575507aebc1f5add4bf0f22d25d77156fd73b9) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `nitro-mcp-toolkit/install` exports `mcpInstallLink`, which builds the link that adds a server to Cursor or VS Code, and `mcpInstallBadge`, which renders the matching SVG badge. Neither mounts a route, so any Nitro app can serve them where it wants:

  ```ts
  import { mcpInstallLink } from 'nitro-mcp-toolkit/install'
  import { mcp } from 'nitro-mcp-toolkit/servers'

  const link = mcpInstallLink({
    client: 'vscode',
    name: mcp.server.name,
    url: 'https://example.com/mcp',
  })
  ```

  In `@nuxtjs/mcp-toolkit`, the `deeplink` and `badge.svg` routes are now off by default. Set `mcp: { install: true }` to serve them, and `<InstallButton>` needs them. They are now mounted for every server, as `<route>/deeplink` and `<route>/badge.svg`, and each deeplink uses its own server's name.

- [#482](https://github.com/nuxt-modules/mcp-toolkit/pull/482) [`2d28e43`](https://github.com/nuxt-modules/mcp-toolkit/commit/2d28e43f849bd9b5e4fc93e461d4ec8a28dd301c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The input helpers (`inputRequired`, `mcpElicit`, `mcpElicitUrl`, `getElicitedContent`, `getInputResponses`, `getMissingInputs`, `canRequestInput`, `getSupportedInputs`, `defineRequestState`) are now the toolkit's own, so they behave the same on every engine and an SDK-engine bundle carries no h3-mcp code. Their failures come from the error catalog: `mcp.INPUT_UNAVAILABLE`, `mcp.INVALID_INPUT_REQUEST`, `mcp.MISSING_CLIENT_CAPABILITY` and `mcp.INVALID_REQUEST_STATE`, with `why`, `fix` and `link` in `data`. A tool that misuses them now gets a JSON-RPC error instead of an `isError` result. State sealed with `defineRequestState` before this release still opens.

- [#457](https://github.com/nuxt-modules/mcp-toolkit/pull/457) [`afa4026`](https://github.com/nuxt-modules/mcp-toolkit/commit/afa4026fcec86149b8680ba99453ff2f80d632f7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Errors now explain themselves to the model, the same way on every engine, and follow the MCP specification. Throw the errors you already use in Nitro, Nuxt or H3, or evlog's `createError`; the toolkit has no error class of its own to learn.

  A tool that throws evlog's `createError` sends its `why`, `fix` and `link` to the model after `[status] message`:

  ```text
  [402] Payment failed
  Why: The card was declined
  Fix: Ask the user for another card
  More info: https://example.com/errors/payment
  ```

  A resource or prompt that throws a 4xx error (`createError({ status: 404 })`, `HTTPError`, or evlog) now answers `-32602` with its message, and a resource adds its `uri` to `data`, as the specification requires for a missing resource. Other errors stay `-32603` with the message kept on the server.

  `McpJsonRpcError` is no longer exported: a tool's failures are `isError` results, and the protocol errors the specification describes are raised by the toolkit. Those carry a stable `id`, `why`, `fix` and `link` in `data`; a missing scope is `mcp.INSUFFICIENT_SCOPE`, documented at https://mcp-toolkit.nuxt.dev/1.x/reference/errors.

### Patch Changes

- [#488](https://github.com/nuxt-modules/mcp-toolkit/pull/488) [`6dc3ffa`](https://github.com/nuxt-modules/mcp-toolkit/commit/6dc3ffaeb2b675ecabaeeec78d1b5190d4fbf44e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Include an evlog error's code in the `isError` text a tool returns. An error from an app's catalog now reads `[402] billing.PAYMENT_DECLINED: Payment failed`, followed by its why, fix and link as before, so the model can name the error it hit.

- [#406](https://github.com/nuxt-modules/mcp-toolkit/pull/406) [`adc5cd9`](https://github.com/nuxt-modules/mcp-toolkit/commit/adc5cd916af71d58ae03c060194ae09136edb443) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Keep continuation helpers compatible with Nuxt's Nitro 2 host types. Input-response helpers and signed request-state codecs now expose canonical H3 v2 event signatures while retaining the shared engine's function references and inferred response types. The test client accepts a request-only fetch handler, including a composed Nuxt handler.

- [#434](https://github.com/nuxt-modules/mcp-toolkit/pull/434) [`733a68c`](https://github.com/nuxt-modules/mcp-toolkit/commit/733a68c96e127b02660863534269e385591f4523) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Support Nitro `3.0.261103-rc`, the release Nuxt 4.7 requires when an app opts into Nitro v3. npm now installs the toolkit next to it, `mcp()` typechecks as a module of that release, and development servers rebuild when a definition file appears, on that release and in Nuxt 4.7 with Nitro v3. The release candidates no longer generate types, so on them only `mcp` is typed in `nitro-mcp-toolkit/servers`; import other servers from their handler id, such as `import adminMcp from '#mcp/admin-mcp/handler'`. Nitro 2 keeps typing every generated export.

- [#405](https://github.com/nuxt-modules/mcp-toolkit/pull/405) [`a9561e5`](https://github.com/nuxt-modules/mcp-toolkit/commit/a9561e5ca0f27e176c5ef937275c7158fc9a8347) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Move the Nuxt module onto the shared Nitro MCP runtime, requiring Nuxt 4.6 or later. Use complete Standard Schema definitions such as `z.object(...)`, explicit request events, and `mcp.servers` for independent endpoint directories and layer overrides. With an input schema, handlers receive `(args, event)`; without one they receive `event`.

  Remove Code Mode, session storage helpers, SDK escape hatches, ambient logger/elicitation wrappers, registry queries, per-definition result caching, and duplicate transport providers. Keep application state and caching in application services; use shared engine helpers for continuations and notifications. Built-in MCP Apps remain deferred.

  Nuxt middleware context and disconnect cancellation reach both discovered and manually composed endpoints. Modern and legacy clients use the shared protocol engine. Public MCP event types now use `h3/generic`, so Nuxt's H3 v1 alias does not change their web-standard request type.

- [#483](https://github.com/nuxt-modules/mcp-toolkit/pull/483) [`2ee004d`](https://github.com/nuxt-modules/mcp-toolkit/commit/2ee004dbc4b25143264da17e68bb6239bfd16d02) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The MCP spec types the toolkit exports (`CallToolResult`, `ContentBlock`, `GetPromptResult`, `ReadResourceResult`, `InputRequiredResult`, `Icon`, `ToolAnnotations`, `StandardTypedV1`, …) are now declared by the toolkit instead of re-exported from h3-mcp. Their shapes are unchanged, so code that imports them needs no change, and the published declarations reference h3-mcp only for extension plugins.

- [#429](https://github.com/nuxt-modules/mcp-toolkit/pull/429) [`a6c0a4b`](https://github.com/nuxt-modules/mcp-toolkit/commit/a6c0a4b35ae702ef94d4e8989bb2147635ac7e29) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Only accept `notifications/cancelled` within a legacy session. On endpoints without legacy sessions, which is the default, the notification is acknowledged and ignored, and a batch containing one is refused with HTTP 400. Requests are still cancelled when their response stream closes. Enable `session` to keep notification-based cancellation for legacy clients.

- [#466](https://github.com/nuxt-modules/mcp-toolkit/pull/466) [`a5323fd`](https://github.com/nuxt-modules/mcp-toolkit/commit/a5323fd99c61915726ae65c4c2cd607f8a9c8777) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Harden request handling found by a security review.

  - On an endpoint without legacy sessions, origin and authentication now run before the cancellation guard reads the request body, so an unauthenticated caller can't make the endpoint buffer a body when `limits.maxBodySize` is lifted.
  - Tracing no longer reads more than 4 MiB of a body before authentication, records no spans for a batch over `limits.maxBatchSize`, and marks notifications in a refused request as failed instead of successful.
  - The SDK engine applies `limits.maxBatchSize` (default `50`, answered with `413`) before dispatching a batch, and counts `subscriptions/listen` streams across requests to one endpoint, so its 1024-subscription limit holds.
  - `session: true` now caps legacy sessions at 1000, as documented. Set `maxSessions` to change it.
  - `evlog({ result: true })` applies `redact` rules inside a tool result's JSON text, including the text the toolkit generates from a returned object, instead of only to `structuredContent`.

- [#423](https://github.com/nuxt-modules/mcp-toolkit/pull/423) [`a4e7919`](https://github.com/nuxt-modules/mcp-toolkit/commit/a4e7919845fd71f167053254faaba5a3d63006ce) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Development servers no longer miss a definitions directory created after startup. The watcher now attaches before it checks the directory, so a folder or file that appears in between still triggers a rebuild.

## 0.4.0

### Minor Changes

- [#374](https://github.com/nuxt-modules/mcp-toolkit/pull/374) [`cc60b41`](https://github.com/nuxt-modules/mcp-toolkit/commit/cc60b415bc04072ce4224c1879a5f2470353733d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Report tool calls. `createMcpHandler({ onToolCall })` is called once per tool call that settles into a result, with the tool `name`, the `result` the client receives, `durationMs` and the `event`. Endpoints served by `mcp()` forward it to the `mcp:tool:called` Nitro runtime hook, so a Nitro plugin can feed usage metrics or audit logs:

  ```ts
  export default definePlugin((nitroApp) => {
    nitroApp.hooks.hook('mcp:tool:called', ({ name, result, durationMs }) => {
      metric('mcp.tool.duration_ms', durationMs, { toolName: name })
    })
  })
  ```

## 0.3.0

### Minor Changes

- [`90cbf89`](https://github.com/nuxt-modules/mcp-toolkit/commit/90cbf8906be41d5a49b04dbde3c8b8eb78ca2538) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `defineMcpPlugins`, so `server/mcp/plugins.ts` is typechecked without a type annotation

  The plugins file is imported only by the generated handler, which is not typechecked with your app. Wrapping its default export replaces the `satisfies ExtensionPlugin[]` the convention used to need, and reports a misspelled `id` or hook where you wrote it:

  ```ts
  // server/mcp/plugins.ts
  import { mcpTasks } from 'h3-mcp/tasks'
  import { defineMcpPlugins } from 'nitro-mcp-toolkit'

  export default defineMcpPlugins([mcpTasks({ max: 100 })])
  ```

  The previous form keeps working — the helper returns the array unchanged, and `ExtensionPlugin` is still exported.

- [#334](https://github.com/nuxt-modules/mcp-toolkit/pull/334) [`bd07588`](https://github.com/nuxt-modules/mcp-toolkit/commit/bd075887606eb06e166971b8e46e9fccf358423c) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `defineMcpTool`, `defineMcpResource` and `defineMcpPrompt` take `scopes`. A call is refused unless the verified access token carries every scope listed, read from `scope` (space-delimited) or `scp` (string or array). A refusal is a JSON-RPC `-32003` naming the missing scopes — under HTTP 403 on the modern revision, in the `200` stream a legacy request gets for every error — and it fails closed: scopes on an endpoint with no OAuth refuse every call.

  ```ts
  export default defineMcpTool({
    scopes: ['todos:write'],
    inputSchema: z.object({ id: z.string() }),
    handler: ({ id }) => remove(id),
  })
  ```

  A scoped definition is still listed, with its scopes in `_meta` and in `handler.definitions`; only the call is gated. Options resolve before a request is authenticated, so nothing that builds a listing has seen the token — use a separate endpoint when a tool's existence is itself sensitive.

- [#323](https://github.com/nuxt-modules/mcp-toolkit/pull/323) [`936679e`](https://github.com/nuxt-modules/mcp-toolkit/commit/936679eb8cf70a139c2a04f805531f2ff40bc87e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The runtime is now [h3-mcp](https://mcp.h3.dev) 0.2.0. `defineMcp*` still wrap plain returns and turn a throw into `isError`; transport, eras, auth, origin, MRTR, and subscriptions come from the engine.

  This is a breaking change on 0.x:

  - `ResourceTemplate` / `completable` are gone. A template is `uriTemplate` plus optional `list` / `complete`; prompt completions live on `arguments`.
  - `inputRequired` / `mcpElicit` / `getElicitedContent` / `defineRequestState` replace `inputResponse` / `acceptedContent`.
  - `legacy` / `responseMode` become `era` (`dual` is the default, `modern` is 2026-07-28 only).
  - `event.context.mcp.mcpReq` / `auth` are gone. Read `inputResponses`, `requestState`, `signal`, and `era` off the engine context.
  - `handler.fetch(req, { authInfo })` is gone; send `Authorization` or `x-api-key`.
  - `handler.bus` / `handler.close` are gone. `handler.notify` still fans out to every listener.
  - Cloudflare no longer needs `nodejs_compat`.
  - An `X-MCP-Tools` header naming an unknown tool is a 400 only after origin and auth have passed, so the name does not leak to a caller who is not allowed through.
  - `createMcpHandler` takes h3-mcp's `{ extensionPlugins }` as a second argument, for tasks and MCP Apps.
  - Engine types (`AuthOptions`, `CacheHints`, `CallToolResult`, `Era`, `PluginOptions`, …) keep their h3-mcp names.
  - `getInputResponses` / `getMissingInputs` / `canRequestInput` / `getSupportedInputs` / `McpJsonRpcError` are re-exported so a handler does not need a second import from `h3-mcp`.
  - `nitro` is an optional peer: it is only required for `nitro-mcp-toolkit/module`. `createMcpHandler` needs `h3`.
  - `createMcpTestClient` accepts `{ headers }` so a Bearer token or `X-MCP-Tools` allowlist does not need a custom `fetch` wrap.
  - Import a mounted handler as `{ mcp }` (or `{ adminMcp }` for `/admin/mcp`) from `nitro-mcp-toolkit/servers`. `#mcp/<slug>/handler` is still what Nitro mounts, not what an app imports.

- [#332](https://github.com/nuxt-modules/mcp-toolkit/pull/332) [`b50badb`](https://github.com/nuxt-modules/mcp-toolkit/commit/b50badb6c8e264ac46a8ffdf1ae63e2a3e8cfd22) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Connectors fill in the issuer conventions of three providers, so `oauth` is one call instead of a JWKS URL you looked up by hand. Each returns the same options object `mcp({ oauth })` and `createMcpOAuth` already accept, and each sits on its own subpath — an app that imports none of them never loads them.

  ```ts
  import { clerk } from 'nitro-mcp-toolkit/oauth/clerk'

  mcp({ oauth: clerk({ resource: 'https://api.example.com/mcp' }) })
  ```

  `clerk` reads `CLERK_PUBLISHABLE_KEY` for the issuer and JWKS, requires `aud` to match the MCP resource, optionally restricts `azp` with `authorizedParties`, and proxies RFC 8414 metadata from Clerk for clients that only look on the resource origin. `okta` covers custom authorization servers and derives JWKS from the issuer. `workos` reads `WORKOS_AUTHKIT_ISSUER` and verifies WorkOS Connect access tokens bound to the MCP resource; AuthKit session tokens are not accepted.

- [#331](https://github.com/nuxt-modules/mcp-toolkit/pull/331) [`6f57222`](https://github.com/nuxt-modules/mcp-toolkit/commit/6f57222a42260019fe1150bac73e79d19029cc23) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `mcp({ oauth })` protects a file-based endpoint without a route file. The module generates the `createMcpOAuth` call, wires it as the handler's `auth`, and mounts the RFC 9728 protected-resource document on the path RFC 9728 derives from `resource` — so a client that gets a `401` can find where to authenticate. `oauth` and `auth` cannot both be set on one endpoint, and a config without a JWKS URL throws at build rather than accepting everything.

  ```ts
  // nitro.config.ts
  export default defineConfig({
    modules: [
      mcp({
        oauth: {
          resource: 'https://api.example.com/mcp',
          authorizationServers: ['https://auth.example.com'],
          jwt: { jwks: 'https://auth.example.com/.well-known/jwks.json' },
        },
      }),
    ],
  })
  ```

- [#330](https://github.com/nuxt-modules/mcp-toolkit/pull/330) [`0d8a574`](https://github.com/nuxt-modules/mcp-toolkit/commit/0d8a5743ad16ff4a55701445637a79222333e240) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `createMcpOAuth` turns an MCP endpoint into an OAuth 2.1 resource server: JWT access tokens are verified against the issuer's JWKS, and the verified claims land on `event.context.oauth`. `iss` defaults to `authorizationServers` and `aud` to `resource`, so a token minted for another service is refused. It also hands you `metadataHandler` and `metadataPath` for the RFC 9728 protected-resource document, which is what a `401`'s `WWW-Authenticate` points clients at. `createMcpOAuth({ verify })` covers opaque tokens instead. This package does not issue tokens — pair it with an authorization server.

  ```ts
  const oauth = createMcpOAuth({
    resource: 'https://api.example.com/mcp',
    authorizationServers: ['https://auth.example.com'],
    jwt: { jwks: 'https://auth.example.com/.well-known/jwks.json' },
  })

  export default createMcpHandler({ auth: oauth.auth, tools: [whoami] })
  ```

- [#333](https://github.com/nuxt-modules/mcp-toolkit/pull/333) [`a9acbe6`](https://github.com/nuxt-modules/mcp-toolkit/commit/a9acbe6e2862bbe935e134c820c5dcd7bdb3f198) Thanks [@HugoRCD](https://github.com/HugoRCD)! - `server/mcp/plugins.ts`, beside `tools/`, `resources/` and `prompts/`, installs h3-mcp extension plugins on that endpoint. Its default export is the array, and `ExtensionPlugin` is now re-exported so the file can name the type it satisfies. A plugin is a live function, so this is how one reaches a generated handler — `mcp()` options cross into generated code as JSON. The file belongs to whichever `mcp()` scans its directory, `.js` / `.mts` / `.mjs` work too, creating it in development needs no restart, and each build names the file it installed.

  ```ts
  // server/mcp/plugins.ts
  import { mcpTasks } from 'h3-mcp/tasks'
  import type { ExtensionPlugin } from 'nitro-mcp-toolkit'

  export default [mcpTasks({ max: 100 })] satisfies ExtensionPlugin[]
  ```

- [#338](https://github.com/nuxt-modules/mcp-toolkit/pull/338) [`6785b95`](https://github.com/nuxt-modules/mcp-toolkit/commit/6785b951a0ca2f8cb45aa8f44e530d8ab150a10a) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Require resource-bound, expiring JWTs. Clerk now checks the MCP resource audience; WorkOS uses an AuthKit issuer (`issuer` or `WORKOS_AUTHKIT_ISSUER`) and Connect resource indicators instead of client-ID session tokens. Disabling generic JWT audience checks requires a custom `verify` callback that validates the resource.

  Apply definition scopes to resource enumeration and completion callbacks and prompt completion. Unauthorized resource enumeration fails the listing before invoking that callback; static metadata remains visible.

  Run plugin setup once and preserve the original event during unknown `X-MCP-Tools` authentication. Use `toolResult()` to return an explicit protocol envelope from a tool with `outputSchema`; plain objects remain schema data.

  Accept the tested Nitro `3.0.260610-beta` peer in addition to stable `3.x`.

### Patch Changes

- [`1a0127a`](https://github.com/nuxt-modules/mcp-toolkit/commit/1a0127a9c0f94fc7bedbf8e77dd4afd183be7705) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Accept readonly definition collections in createMcpHandler and index X-MCP-Tools selections while preserving registration order and request isolation.

- [`6c85cf9`](https://github.com/nuxt-modules/mcp-toolkit/commit/6c85cf9397997697bb2160eff0f0fb69be523a90) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Reuse the most recent `X-MCP-Tools` selection to avoid repeated parsing and sorting. Authentication and scope checks still run for every request.

- [#326](https://github.com/nuxt-modules/mcp-toolkit/pull/326) [`cc37bfc`](https://github.com/nuxt-modules/mcp-toolkit/commit/cc37bfc5095fa45980ec84c1d8f8155a58a109c0) Thanks [@onmax](https://github.com/onmax)! - Advertise and validate Valibot schemas, including schemas with trim actions, for tool inputs, tool outputs, and prompt arguments.

## 0.2.0

### Minor Changes

- [#311](https://github.com/nuxt-modules/mcp-toolkit/pull/311) [`d623f33`](https://github.com/nuxt-modules/mcp-toolkit/commit/d623f33f830bb7126811db6248ecce5ad1f3f9cf) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Tool, resource and prompt handlers now receive the request's `H3Event` directly instead of a separate context object, with everything MCP-specific attached at `event.context.mcp` — mirroring h3-mcp's event-first shape. This is a breaking change: `context.mcp.raw` moves to `context.mcp.mcpReq`, and anything reading the old context object needs to read off `event.context.mcp` instead.

  Also adds a declarative `auth` gate to `createMcpHandler` (bearer/API-key tokens, a custom `validate` callback, OAuth protected-resource metadata), and its JSON-serializable subset — a static token list — as an `auth` option on `mcp()`.

- [#320](https://github.com/nuxt-modules/mcp-toolkit/pull/320) [`108baa7`](https://github.com/nuxt-modules/mcp-toolkit/commit/108baa7fbfa193302c8db9e6ef052f5e1c5b00cf) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Clients can send an `X-MCP-Tools` header with a comma-separated list of tool names to limit what `tools/list` exposes. Unknown names return HTTP 400. `handler.definitions` stays the full catalog.

## 0.1.0

### Minor Changes

- [#310](https://github.com/nuxt-modules/mcp-toolkit/pull/310) [`8db8e10`](https://github.com/nuxt-modules/mcp-toolkit/commit/8db8e10eb7ca5b99df0e0a5ae2ea6c9a88dc26e1) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Moved off the alpha-only manual release track onto the same changesets flow as `@nuxtjs/mcp-toolkit`: versions and publishes from a PR, ships to the `latest` npm dist-tag. While the package stays pre-1.0, breaking changes are released as `minor` bumps rather than `major`.
