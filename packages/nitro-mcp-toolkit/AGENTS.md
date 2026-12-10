# nitro-mcp-toolkit

Rules for the shared runtime and the Nitro module. They add to the root `AGENTS.md`; paths are relative to this package. Each line is a constraint the code does not show. Read how a feature works from its source, tests and docs page, not from here.

## Paths and platforms

- Relative imports inside `src` carry their `.ts` extension; the stub build loads the source through Node.
- Handle paths with `pathe`, never `node:path`. Paths end up in generated code and are compared with `tinyglobby` results, which use `/` on Windows too. `src/runtime` touches no paths.
- The one exception: give `fs.watch` the platform's own separators (`normalize` from `node:path` in `src/module/watch.ts`). On Windows a separator mismatch, or an 8.3 short path, aborts the process on a native assertion no `try` can catch; tests take the `realpath` of their `mkdtemp` directory for the same reason.
- `src/runtime` imports no Node built-ins, so it runs on edge runtimes, including Cloudflare without `nodejs_compat`.
- The `test-windows` CI job runs this package's suite alone; its e2e build is what proves generated absolute paths resolve on Windows.

## Discovery and generated code

- Each `mcp()` instance globs only its own `dir` and generates its own registry. Do not restore a global definition pool, handler attribution or orphan filtering; `src/module/report.ts` reports what each endpoint serves instead.
- `mcp()` options reach generated code as JSON. Live values (callbacks, plugins, extensions, auth) come from discovered files such as `<dir>/index.ts`, the `auth` module and `<dir>/extensions.ts`, never from module options. A missing or invalid auth export fails closed.
- Generated code imports the bare `nitro-mcp-toolkit` specifier, as a user file does, so an app loads one toolkit instance.
- `nitro-mcp-toolkit/servers` is a virtual module. Do not alias it to another virtual: Rolldown's `resolve.alias` skips other plugins' `resolveId`, so the target never loads.
- Keep `src/runtime/virtual.d.ts` a global declaration file with no top-level import or export, or its `#mcp/*/handler` declaration silently does nothing. The dts pass drops triple-slash references, so `build.config.ts` re-attaches it; keep its inline import relative, because `typecheck` runs without a build.
- Nothing imports a new definition file, so only a rebuild picks it up: the watcher calls the host's reload hook. A new discovered file convention needs `discover.ts`, `template.ts`, `watch.ts` (`couldChangeServed` and `served`) and `report.ts`, or creating the file triggers no rebuild.
- `McpNitro` names only hooks every supported Nitro release has; version-specific hooks come from each entry point's `McpNitroHost`.
- Keep `defineMcpExtensions`'s parameter a readonly array, not a generic: inferring a generic loses excess-property checks, so a misspelled hook passes.

## Public API and errors

- Export only toolkit names. Engine concepts are `Mcp`-prefixed toolkit interfaces, never aliases or re-exports of h3-mcp types; spec types keep their spec names in `src/runtime/spec.ts`. `test/types.test.ts` pins both and the option set of `McpHandlerOptions`.
- Keep engine internals behind non-exported symbols (`buildDefinition`, `definitionSchemas`, `oauthChallenge`); symbol keys survive the spreading the generated registry and adapters do.
- Applications throw H3, Nitro, Nuxt or evlog errors; never export `McpError`. Protocol errors come from the `mcpErrors` catalog and misconfiguration from `configError`. Each catalog id needs a heading in `apps/docs/content/7.reference/4.errors.md`, in catalog order (`test/errors.test.ts`).

## Engines

- Protocol features (extensions, events, skills, tasks, input helpers, observers, feedback) are toolkit code that both engines serve the same way. Keep feature logic out of `engines/`; an engine only adapts the shared catalog and extensions.
- An engine declares what it refuses in `supports`, and `serveWithEngine` refuses those options with `mcp.UNSUPPORTED_BY_ENGINE`; engines carry no checks of their own.
- Keep both engines plain object literals so the unused one tree-shakes, and keep h3-mcp imports out of `engines/sdk*`.
- The Vitest `sdk` project reruns engine-facing tests on the SDK engine. Skip a case there with `onSdk` (`test/helpers/engine.ts`) only for a documented engine difference.
- `h3-mcp` is pinned. Patch its gaps in `engines/h3-mcp.ts` or the toolkit, with a test, and drop each patch once the pinned release handles it: legacy result projection and the full `serverInfo` stamp (`test/server-info.test.ts`), `{+var}` templates and extension result `ttlMs`/`cacheScope` (`test/skills.test.ts`), the sessionless cancellation guard (`src/runtime/cancellation.ts`), and the gate-first path for `enabled`/`toolEnabled`.
- Do not go back to rewriting every modern response to stamp `serverInfo`: re-serializing doubled the time for a 300 KB result.
- `defineRequestState` keeps h3-mcp 0.2.0's sealed format so state sealed before an upgrade still opens (`test/mrtr.test.ts`).

## Security invariants

- The default origin check accepts only a loopback page the app serves to itself. Keep the loopback condition: `event.url` reads `Host`, so a plain same-origin comparison passes under DNS rebinding.
- Nothing reads a request body before origin and auth pass. `engines/gate.ts` answers exactly as h3-mcp does, and pre-auth reads stay within the engine's body limit.
- Scopes fail closed: scopes on an endpoint without OAuth refuse every call. Read them from `scope` and `scp` only. In tests, assert the `-32003` code rather than the HTTP status unless the test pins an era.
- A tool hidden by `enabled` or `toolEnabled` answers exactly like an unknown name, with no `insufficient_scope` challenge. Endpoints without either predicate keep the synchronous, header-cached path; check with `pnpm bench:nitro`.
- Derive the site origin from `siteOrigin()` (`src/runtime/oauth-url.ts`), never from `Host` or `X-Forwarded-Host`.
- Load jose only through the dynamic import of `src/runtime/oauth-jwt.ts`. A static import fails the packed tree-shaking test and the consumer benchmark.
- Attribute callers to observers only through `src/runtime/caller.ts`. Never record a raw `sub`, other claims or raw user agents: a provider's `sub` can be an email address.
- `accounts()` stays stateless, and upstream identity providers belong in the app's own auth.
- Outbound fetches (webhooks, client metadata, JWKS) refuse address literals but do not resolve DNS; document nothing stronger.

## Integrations

- OpenTelemetry, `@vercel/otel`, evlog and the official SDK are optional peers, never dependencies. `@opentelemetry/api` must be the app's own copy, or the app's spans become no-ops.
- PostHog takes a duck-typed `posthog-node` client. Do not depend on `@posthog/mcp`: it patches official-SDK servers and never sees the h3-mcp engine.
- Write the `jsonrpc.request.id` and `rpc.status_code` span attributes as strings; evlog's OTLP mapping skips numbers.
- An observer error never fails the request (`safely` in `src/runtime/observe.ts`), and with no observers nothing is wrapped.
- Feedback is collected and delivered, never grouped. Do not add destinations that open an issue per report.

## Nitro 2 adapter

- Only imports from the toolkit runtime and h3-mcp resolve to the internal H3 v2; the host keeps H3 v1. The Nitro 2 module inlines the runtime, h3-mcp, H3 v2 and jose; an external jose gets copied by Nitro's tracer.
- H3 v1 does not cancel a returned web stream when the socket closes, so the adapter relays SSE and cancels the reader itself.
- `explainMissingNode` (`src/runtime/node-event.ts`) returns `undefined` and warns once. Do not make it throw, and do not shim `event.node` with H3 v1.

## Benchmarks and packed consumers

- `pnpm bench:nitro <baseline-ref> [candidate-ref]` and `pnpm bench:consumer`: see `benchmarks/README.md`. Run `HEAD HEAD` first to see the noise floor.
- The workerd run in `pnpm test:package` pins compatibility date `2026-08-03` (`scripts/verify-nitro-package.ts` at the repo root). Do not bump it: later dates enable Node.js APIs by default and would hide a Node built-in import.
