# AGENTS.md

A guide for AI coding agents working on the Nuxt MCP Toolkit project.

## Project Overview

**Nuxt MCP Toolkit** integrates the shared `nitro-mcp-toolkit` runtime into Nuxt 4.6 or later and enables developers to create [Model Context Protocol (MCP)](https://modelcontextprotocol.io) servers directly in their Nuxt applications. It provides automatic discovery of tools, resources, and prompts with zero configuration - just create files and they're automatically registered.

### Monorepo Structure

This is a pnpm monorepo managed with Turborepo:

```
nuxt-mcp-toolkit/
├── packages/
│   └── nuxt-mcp-toolkit/     # Main module (published as @nuxtjs/mcp-toolkit)
├── apps/
│   ├── docs/                 # Documentation site (mcp-toolkit.nuxt.dev)
│   ├── playground/           # Development playground for testing
│   ├── mcp-starter/        # Minimal MCP template (`pnpm dev:starter`)
│   └── nitro-playground/   # Bare Nitro v3 app for nitro-mcp-toolkit (`pnpm dev:nitro`)
```

## Development Environment Setup

### Prerequisites

- Node.js 18+
- pnpm 9.15.0+

### Initial Setup

```bash
# Install dependencies
pnpm install

# Generate type stubs (required before first run)
pnpm run dev:prepare

# Start the playground
pnpm run dev

# Start the docs site
pnpm run dev:docs

# Start the minimal MCP starter
pnpm run dev:starter
```

## Common Commands

Run from the repository root:

| Command | Description |
|---------|-------------|
| `pnpm dev` | Start the playground app |
| `pnpm dev:nitro` | Start the Nitro playground and its inspector UI on port 3030 |
| `pnpm probe:nitro` | Drive the Nitro playground with a real MCP client, from the CLI |
| `pnpm dev:starter` | Start the minimal MCP starter app |
| `pnpm dev:docs` | Start the documentation site |
| `pnpm build` | Build all packages |
| `pnpm build:module` | Build only the module |
| `pnpm build:nitro` | Build only the Nitro toolkit |
| `pnpm build:docs` | Build only the docs |
| `pnpm test` | Run all tests |
| `pnpm lint` | Run ESLint |
| `pnpm lint:fix` | Fix ESLint issues |
| `pnpm typecheck` | Run TypeScript type checking |
| `pnpm eval` | Run MCP evals (docs) |
| `pnpm eval:ui` | Run MCP evals with UI (docs) |

## Project Structure

### Main Module (`packages/nuxt-mcp-toolkit/`)

```
packages/nuxt-mcp-toolkit/
├── src/
│   ├── module.ts                    # Main module entry point
│   ├── setup/auto-imports.ts        # Nuxt helper and component registration
│   └── runtime/
│       ├── components/              # Vue components (InstallButton)
│       └── server/
│           ├── handler.ts          # Nuxt route adapter
│           ├── index.ts            # Shared runtime exports
│           ├── mcp/
│           │   ├── devtools/       # Inspector launcher
│           │   ├── badge-image.ts  # Installation badge
│           │   └── deeplink.ts     # Client installation link
│           ├── plugins/llms.ts     # Optional llms.txt discovery
│           └── types/               # TypeScript types
└── test/
    ├── *.test.ts                    # Test files
    └── helpers/                     # Test utilities
```

### Documentation (`apps/docs/`)

Built with Nuxt Content. The site is versioned like nuxt.com: each version in `apps/docs/shared/utils/versions.ts` is served under its own prefix (`/0.x`, `/1.x`) from its own collection. The site deploys from `main`, and `v1` carries the same docs app so its pull request previews match it, adapted only where its module's API differs (the docs' own `server/mcp` definitions and MCP discovery settings). `LOCAL_DOCS_BRANCH` in `versions.ts` names the branch the file is on: that version is read from the checkout, and every other version is cloned from its branch's `apps/docs/content` at build time. 1.0 pages are written on `v1` with unprefixed internal links, which the build prefixes. Docs app changes land on `main`, and reach `v1` by merging `main` into it; the landing page (`content/index.md`) is part of the app, not of a version. Preview another version's local checkout with `DOCS_CONTENT_1X=/path/to/apps/docs/content pnpm dev` from `apps/docs` (Turbo's strict env mode drops it under `pnpm dev:docs`). Redirects for moved pages live in `apps/docs/nuxt.config.ts`. Agent output is versioned the same way: `/<version>/llms-full.txt` and `/<version>/.well-known/skills/` serve each branch's pages and `apps/docs/skills`, while the unprefixed `/llms-full.txt` and `/.well-known/skills/` serve the default version.

MCP definitions are in `server/mcp/`:

```
apps/docs/server/mcp/
├── tools/           # MCP tools (list-pages, get-page)
├── prompts/         # MCP prompts (create-tool, troubleshoot, etc.)
└── resources/       # MCP resources
```

### Playground (`apps/playground/`)

A full-featured example app demonstrating module usage with authentication, todos, and various MCP definitions.

### Nitro Playground (`apps/nitro-playground/`)

A bare Nitro v3 app used to exercise `nitro-mcp-toolkit`. `pnpm dev:nitro` serves an **inspector** on port 3030 that lists every definition, generates a form from its advertised schema, renders the result, and exposes the raw JSON-RPC — use it in preference to `pnpm probe:nitro`, which is the same thing as a CLI. The inspector (`apps/nitro-playground/public/inspector.js`) speaks MCP directly over `fetch` rather than through the SDK, so it stays dependency-free and fails whenever the HTTP surface regresses; it is the seed of the Wave 6 dev inspector. The connection form selects a same-origin endpoint and keeps bearer tokens only in memory; all catalog pages are loaded on both protocol revisions. It depends on the toolkit as a plain `workspace:*` dependency and imports it by its public specifier, with **no alias**, so it validates the same resolution a user gets — a broken `exports` map fails here. Source-level reloading comes from two pieces instead: `dev:nitro` first runs `obuild --stub`, which points the toolkit's `dist` at its source, and the app's `devServer.watch` reloads when that source changes. Full workspace preparation builds the Nitro declarations for Nuxt consumers, while `dev:nitro` leaves source stubs in `dist`; run `pnpm build:nitro` for a real artifact before publishing or measuring bundle size.

Relative imports inside `packages/nitro-mcp-toolkit/src` must carry their `.ts` extension — that is what makes the source loadable by Node, and therefore what makes the stub work.

The app installs `mcp()` from `nitro-mcp-toolkit/module` twice, on `/mcp` and `/admin/mcp`, so both discovery and the multi-server case stay exercised by hand. Nothing collects definitions: dropping a file under `server/mcp/{tools,resources,prompts}` is the whole wiring, and its filename is its name. The package's own e2e fixture passes the `mcp()` instances to `createNitro` instead of declaring them in a `nitro.config.ts` — Nitro's config loader would otherwise transform `src/module` a second time, which wrecks coverage attribution. The playground is what proves a real `nitro.config.ts` can import the module by its public specifier.

**Definitions belong to whichever `mcp()` scans their directory, and to nothing else.** Each instance globs its own `dir` and generates its own registry, so `/mcp` does not filter the admin definitions out — they were never in it. The Nuxt module delegates to this same per-endpoint discovery model; do not restore the old global pool, handler attribution, or orphan filtering. What the directory model can hide instead is a definition no instance scans, which is why every build reports what each endpoint serves (`src/module/report.ts`), and why the report warns about an empty `dir` or a near-miss directory name. The runtime side of the same set is `handler.definitions`, JSON-serializable and filtered with `Array.filter` rather than a query API.

`dir` can also be an array in priority order: the first root containing the same relative definition file wins, and all roots are watched. Plugins come from the first root containing `plugins.*`; an ambiguous pair in that root remains an error. Framework integrations add generated module specifiers through `include.tools`, `include.resources`, `include.prompts`, and `include.plugins`. Definition modules default-export one definition; plugins modules default-export arrays appended after the discovered plugins. Included definitions remain additive and participate in duplicate validation.

**Discovery generates registry and handler Nitro virtual modules per instance** — `#mcp/<slug>/registry`, which imports each definition file, and `#mcp/<slug>/handler`, which is what `options.handlers` mounts. A metadata-only `#mcp-config:<route>` virtual also exposes the resolved name, description and website to Nuxt installation links and `llms.txt`, without loading definitions or plugins. Apps never import those ids: every instance is re-exported from a third virtual, `nitro-mcp-toolkit/servers` (`mcp` for `/mcp`, `adminMcp` for `/admin/mcp`). These were established empirically and are easy to break:

- A bare `nitro-mcp-toolkit` import inside a virtual module resolves fine, in dev and in a production build, so the generated handler imports the toolkit exactly as a user's file does — one module instance.
- The registry inlines its own `fromFile` helper rather than importing one, which keeps build-time naming out of the runtime bundle and the runtime free of an export that only generated code would call.
- `nitro-mcp-toolkit/servers` is itself a virtual (the barrel that re-exports every `#mcp/<slug>/handler`). Do not alias it to another virtual: Rolldown's `resolve.alias` does not call other plugins' `resolveId`, so the replacement is never loaded. The published stub types `mcp`. On Nitro 2, extra names are written to `mcp-servers.d.ts` beside Nitro's generated types and referenced from its `nitro.d.ts`, through `types:extend`. Nitro 3 release candidates generate no types and have no such hook, so there extra names stay untyped and `#mcp/<slug>/handler` is the typed import. A route may still `import mcp from '#mcp/mcp/handler'` — `src/runtime/virtual.d.ts` declares the pattern `#mcp/*/handler`. That declaration must stay a **global** file — the same lines inside a `.d.ts` that has a top-level export are read as an augmentation of a module that does not exist, and silently do nothing. The **dts pass drops triple-slash references**, so `build.config.ts` re-attaches the one in `src/runtime/index.ts` and ships the declaration next to the built types, rewriting its inline import from `./index.ts` to `./index.mjs`; do not point that import at the package's own name, since `typecheck` does not depend on a build and would then fail on a fresh clone.
- **Dev pickup needs a rebuild hook.** A new file is imported by nothing, so neither the bundler's graph nor `devServer.watch` (which reloads the worker without rebuilding) can notice it; only a rebuild re-renders the registry. The module therefore watches the definitions directory itself with `fs.watch` and calls the host's `reload`: `build:reload` and then `rollup:reload` on Nitro 3, whose release candidates renamed the hook and redirect only listeners from the old name, and `rollup:reload` on Nitro 2.
- **Hook names are checked against each host's own list**, so `McpNitro` (`src/module/nitro.ts`) names only hooks every supported Nitro release has. Anything version-specific — the rebuild and the types hook — comes from each entry point as an `McpNitroHost`, typed against that release's real `Nitro`.

## Releasing

Both published packages go through the same flow: add a changeset, merge, and the `release` workflow opens a "Version Packages" PR; merging that PR publishes to npm and creates a GitHub Release per package. `main` publishes stable 0.x versions under `latest`, while `v1` publishes `1.0.0-beta.N` under `beta`. Breaking changes on the stable 0.x line use `minor` changesets; the 1.0 stack uses `major` changesets.

**Both packages publish through npm trusted publishing, with no npm token.** They belong to two npm accounts (the Nuxt org owns `@nuxtjs/mcp-toolkit`, a personal account owns the unscoped `nitro-mcp-toolkit`), and each has a trusted publisher for `nuxt-modules/mcp-toolkit` and `release.yml` configured on npmjs.com. `pnpm publish` exchanges the job's OIDC token (`id-token: write`) for a per-package token, so one `changeset publish` covers both accounts. A new package needs its own trusted publisher before its first release. When the exchange fails, pnpm only warns and falls back to configured credentials; with none configured, the `PUT` comes back `404 Not Found`, npm's way of saying "not authorized". That 404 is how the rejected `NPM_TOKEN_ALPHA` granular token broke `nitro-mcp-toolkit@0.5.0`.

`prepack` runs `obuild` in the Nitro package and `nuxt-module-build` in the Nuxt package, so a stale `dist` can never be published, which matters because `dev:prepare` leaves stubs there.

### MCP Starter (`apps/mcp-starter/`)

A minimal Nuxt app with one tool, one resource, and one prompt (explicit `@nuxtjs/mcp-toolkit/server` imports). Readers scaffold **only** this folder via giget/tiged (see [apps/mcp-starter/README.md](apps/mcp-starter/README.md)). Short blog paste: [PROMPT.md](apps/mcp-starter/PROMPT.md). In the monorepo, run **`pnpm build:module`** before `pnpm dev:starter` so `server` exports exist.

## Changesets

### 1.0 integration branch

1.0 work targets `v1`, with small dependent PRs following [the rollout plan](.github/V1_ROLLOUT.md). Stable 0.x work continues on `main`. Do not open the integration branch or its stack against `main` before GA; CI rejects that route.

Built-in MCP Apps are excluded from the 1.0 beta: do not restore `defineMcpApp`, `useMcpApp`, the `/app` package export, `app/mcp` discovery, or Vue widget bundling from the prototype. Move server-side App handlers into regular `server/mcp/tools` definitions. General metadata, resources, and plugins remain supported; a later Apps integration requires its own review.

The 1.0 migration targets the current published MCP specification, presently `2026-07-28`; verify the revision before release. Audit old Nuxt APIs before porting them, following the keep/replace/remove decisions and compatibility gate in [the rollout plan](.github/V1_ROLLOUT.md#specification-alignment). Retire Code Mode, protocol-session helpers, SDK escape hatches, and the old provider runtime instead of wrapping them for API compatibility. Legacy client support belongs in the shared engine; it does not require preserving obsolete toolkit APIs. Do not advertise full specification or client compatibility without tests of the packed framework consumers.

`v1` is in Changesets prerelease mode with the `beta` tag, and its Changesets base branch is `v1`. The release workflow runs automatically after merges into `main` or `v1`: pending changesets open a version PR against that branch, and merging the version PR publishes its packages. Do not merge a version PR, enter or exit prerelease mode, or dispatch a release without the maintainer's explicit instruction. The foundation activates beta mode and includes major changesets for both packages; versions change in the generated version PR.

**Every user-facing change to a published package needs a changeset.** Before opening a PR that touches `packages/nuxt-mcp-toolkit` or `packages/nitro-mcp-toolkit`, run `pnpm changeset` and commit the generated `.changeset/*.md` file alongside the code.

- **When to add one:** any change that affects the public API, adds a feature, fixes a bug, or introduces a breaking change in either package.
- **When you can skip:** changes confined to `apps/*` (docs, playground, mcp-starter, nitro-playground) or repo tooling (CI config, lint config, test refactors) that don't touch a published package.
- **Bump type:** `patch` for fixes, `minor` for features. On `main`, both packages remain pre-1.0 (`0.x`), so a breaking change is also `minor`. The 1.0 migration on `v1` uses `major` changesets to target `1.0.0-beta.N`.
- **Description:** write from the consumer's perspective — what changed and how to use it. Look at existing files in `.changeset/` for tone and depth.

A PR without a changeset for a user-facing change should not be merged. For the rare change that genuinely needs no release note, run `pnpm changeset add --empty`.

## Commits & PR Titles

PR titles and commits follow [Conventional Commits](https://conventionalcommits.org). The CI source of truth is `.github/workflows/semantic-pull-request.yml` (lints PR titles via `amannn/action-semantic-pull-request`); `.github/pull_request_template.md` mirrors the same lists for contributors.

- **Subject must not start with an uppercase letter.** `feat: add stream server` ✓ — `feat: Add stream server` ✗.
- **Current scopes:** `deps`, `docs`, `module`, `nitro`, `playground`. Use `module` for `@nuxtjs/mcp-toolkit` changes and `nitro` for `nitro-mcp-toolkit` changes; omit the scope for cross-cutting changes (CI, root tooling, anything touching both packages).
- **When you add a new scope**, add it to **both** `.github/workflows/semantic-pull-request.yml` and `.github/pull_request_template.md`, in alphabetical order. Title validation reads the base branch's scope list, so a scope introduced in the same PR that uses it won't validate — register it in a preceding PR, or omit the scope on the introducing PR.

## Code Style and Conventions

### General

- **TypeScript** is required for all code
- **ESLint** with `@nuxt/eslint-config` (stylistic rules enabled)
- **Zod** for schema validation (use `z` from `zod`)
- Run `pnpm lint:fix` before committing
- **No type workarounds.** Never use `as unknown as X`, `@ts-ignore`/`@ts-expect-error`, or `any` to silence a type error. If a type genuinely can't be named (e.g. an unexported upstream type), restructure the code so it isn't needed — plain functions/objects over library helpers when the helper's return type isn't portable, explicit local types, or an issue upstream. Ask before reaching for a cast.
- **Comments are the exception, not the default.** Don't add comments that restate what the code does, header/banner comments on every function, or long comment blocks explaining a workaround — instead avoid needing the workaround. Only comment genuinely non-obvious rationale ("why", not "what"), and keep it to one or two lines.
- **Match the ecosystem a package sits on.** `packages/nuxt-mcp-toolkit`, `apps/docs`, and `apps/playground` stay on Nuxt-ecosystem tooling (`nuxt-module-build`, ESLint + `@nuxt/eslint-config`), since that's what their users/contributors expect. `packages/nitro-mcp-toolkit` sits directly on `nitro`/`h3` with no Nuxt in between, so it uses that ecosystem's own tooling instead: `obuild` for building and `oxlint` + `oxfmt` for linting/formatting (config in `.oxlintrc.json` / `.oxfmtrc.json`). Don't mix conventions within a single package, but different packages can follow different ecosystems when that's genuinely what they're built on.
- **Reuse what's already a dependency.** Before adding a bespoke hook/event system, cache layer, router, etc., check whether a package already in the dependency tree (e.g. `hookable`, `ohash`, `rou3` via `nitro`/`h3`) covers the need — it's free to use and matches the ecosystem's own conventions.
- **Paths in `packages/nitro-mcp-toolkit` go through `pathe`, never `node:path`.** Every path the module handles ends up in generated code, in a log line, or compared against a `tinyglobby` result — and glob results use `/` on Windows too. `pathe` normalizes everything to `/`, drive letters included, so the module produces the same strings on all three platforms and its tests can assert them. The runtime (`src/runtime`) touches no paths at all.

  **One exception, and it is not optional: `fs.watch` must be given the platform's own separators.** libuv compares the paths it reports against the one it was told to watch, and on a mismatch it calls `abort()` — the process dies on a native assertion (`!_wcsnicmp(filename, dir, dirlen)`, `src\win\fs-event.c`) that no `try` can catch. `watch.ts` therefore passes `node:path`'s `normalize` at that single call site and keeps `pathe` for everything it compares. The same assertion fires on an 8.3 short path, which is why tests take the `realpath` of their `mkdtemp` directory.

### Code style — no slop

- **No gratuitous defensive code.** Don't add try/catch, null checks, or input validation the surrounding file doesn't have — especially on paths already validated upstream (e.g. Zod-validated tool/resource/prompt input). Match the file's level of paranoia.
- **No silent fallbacks.** No empty `catch`, no `?? default` that masks a bug. If something can fail, let it fail loudly or handle it explicitly.
- **No speculative code.** No unrequested options or parameters, no "just in case" branches, no keeping an old code path alongside a new one. Delete dead code.
- **Prefer deleting and simplifying over working around.** If a fix needs a workaround, question the design before adding the workaround.
- **This extends to prose too**: test names, error messages, changeset descriptions, PR bodies. Factual and plain — no emoji, no superlatives, no filler.

### Platform support (`nitro-mcp-toolkit`)

The runtime imports no Node built-ins: h3-mcp owns the protocol, and the toolkit is otherwise web-standard. Keep it that way — a Node built-in would cost the edge story, including Cloudflare without `nodejs_compat`.

Windows is covered by a dedicated `test-windows` CI job that runs this package's suite alone, since it is the only one whose behaviour depends on the OS. Its e2e test builds a real Nitro app, which is what proves the absolute paths in the generated registry resolve there.

**h3-mcp owns origin allow-listing; the toolkit supplies the loopback default** via `origin.validate`. The default accepts a page the app serves to itself on a loopback host and refuses every other origin; requests with no `Origin` — every MCP client proper — are unaffected. The loopback condition is not decoration: `event.url` reads the `Host` header, so a bare same-origin comparison is satisfied by DNS rebinding, where the attacker's own hostname lands in both `Host` and `Origin`. Do not drop it to "simplify" the check. `allow` adds explicit origins on top of the default; a user's own `allow` list does not cost the loopback case. On the h3-mcp engine without legacy sessions (`dual`/`legacy` era), the cancellation guard has to read the body, so origin and auth run first through `engines/gate.ts` (the SDK engine's gate) and the admitted request reaches an h3-mcp handler with neither configured: nothing reads an unauthenticated body, and nothing authenticates twice. Keep `gate.ts` answering exactly as h3-mcp does.

The runtime is written against a pinned `h3-mcp` (currently 0.2.0). That release dropped the `Mcp` prefix on types, owns MRTR helpers and RFC 9728 `resourceMetadataUrl`, and requires URI templates to pass through `defineResourceTemplate` so RFC 6570 matching is in the bundle — `defineMcpResource` already does that. The toolkit owns the elicitation kit (`inputRequired`, `mcpElicit`, `mcpElicitUrl`, `getElicitedContent`, `getInputResponses`, `getMissingInputs`, `canRequestInput`, `getSupportedInputs`, `defineRequestState`) in `src/runtime/input.ts`, so every engine serves it and an SDK bundle carries no h3-mcp code. The helpers read only `event.context.mcp`, which each engine fills. `defineRequestState` keeps h3-mcp 0.2.0's sealed format (`h1.` prefix, HMAC-SHA-256, bind label), so state sealed before an upgrade still opens; `test/mrtr.test.ts` checks both directions.

**Errors are the toolkit's own** (`src/runtime/errors.ts`), and applications never need a toolkit error class: they throw H3, Nitro, Nuxt or evlog errors. `McpError` is internal (JSON-RPC `code`, modern-revision `status`, evlog's `id`/`why`/`fix`/`link`); do not export it. `asProtocolError` recognises it and h3-mcp's branded `McpJsonRpcError` (from engine context helpers such as `requireClientCapability`) by `Symbol.for` brands, and each engine translates at one point: `relay` in `engines/h3-mcp.ts`, `guard` in `engines/sdk.ts`, with `protocolData` merging guidance into `data`. Following the spec, tool failures are `isError` results (evlog and H3 errors render as `[status] message` plus `Why:`/`Fix:`/`More info:`), and resource or prompt 4xx errors become `-32602` through `asRequestError`; other errors stay `-32603` with the message kept server-side. Every protocol error the toolkit raises comes from `mcpErrorCatalog` through `catalogError`. Every misconfiguration comes from `mcpConfigErrorCatalog` through `configError`, a plain `Error` whose message ends with the fix and a docs link; generated handler code bakes that message in at build time. Each id in either catalog needs its heading in `apps/docs/content/7.reference/4.errors.md`, in catalog order, which `test/errors.test.ts` checks.

**The public API names only toolkit types.** Engine concepts are exported under `Mcp`-prefixed names (`McpAuthOptions`, `McpEra`, `McpExtensionPlugin`, `McpRequestContext`, …), and MCP spec types keep their spec names; never re-export an h3-mcp type under its own name. The spec types live in `src/runtime/spec.ts`, structurally identical to h3-mcp 0.2.0's so the default engine accepts them; `test/types.test.ts` fails if either side drifts. Only the plugin types (`ExtensionPlugin`, `PluginOptions`) still come from h3-mcp, because plugins are its contract. `McpHandlerOptions` lists each option it maps onto the engine instead of extending h3-mcp's `HandlerOptions` — `test/types.test.ts` pins the set, so a new option is a deliberate change. h3-mcp's own `H3EventContext.mcp` augmentation still widens `McpEvent.context.mcp` to the engine's full context; that leak goes away only with the engine. `McpRequestContext`, `McpAuthOptions`, `McpOriginOptions`, `McpSessionOptions` and `McpLimitsOptions` are written out as toolkit interfaces rather than aliases, so an engine upgrade cannot silently change them. A definition's engine registration lives under a non-exported symbol (`buildDefinition` in `src/runtime/definition.ts`), and so does what an `McpOAuth` needs for its challenges (`oauthChallenge`), so neither is part of the public shape; symbol keys survive spreading and `Object.assign`, which the generated registry and the provider adapters rely on. Extension plugins are documented as experimental: they are h3-mcp's plugin contract. `nitro` and `nitropack` are optional peers used by their module entrypoints; H3 v2 is an internal dependency.

**`X-MCP-Tools` is the same kind of gate** (`src/runtime/tools-header.ts`): allowlist of tool names, HTTP 400 on unknowns. Unknown names run a separate engine with no application definitions or plugins on the original event, so authentication sees middleware context and the original body. `handler.definitions` stays the full catalog. Tool names and registration positions are indexed once; the last header selection is retained per handler to avoid repeated parsing and sorting. The cache holds only catalog membership, never authentication or request state. Different selections replace it, and every request still runs auth and scope checks.

**Agent intent and model wrap each tool's input schema, not the engines** (`src/runtime/intent.ts`). One wrapper advertises and strips both `context` (`intent`) and `llm_model` (`model`); the feedback tool takes only `llm_model`. `modelOf` prefers Codex's `_meta['x-codex-turn-metadata'].model`, read from `event.context.mcp.meta` even without `model`, over the argument, and drops blank and `unknown` values. Both engines advertise through the schema's `jsonSchema.input` and pass the `validate` result's `value` to `call`, so the wrapper adds `context` to the advertised schema, strips it before the original validator runs, and keys the scrubbed text by the validated value; `observe()` reads it from `arguments`. Do not move it onto `event.context.mcp`: h3-mcp owns that type, and a legacy batch shares one event across calls. The wrapper applies after `observeAdded` and before the feedback hints, and gives the feedback tool, whose identity the hints compare, only `llm_model`.

**`nitro-mcp-toolkit/posthog` is an observer that builds PostHog MCP Analytics events itself**, against PostHog's documented event schema, through a duck-typed `posthog-node` 6 client the app passes in. Do not depend on `@posthog/mcp`: its `instrument()` patches official-SDK servers and never sees the h3-mcp engine. Send arguments and results only with `payloads`, after PostHog's documented redaction and 100 KB budget; scrub every free-text property with `scrub.ts`. `initialize` and `tools/list` reach no definition, so their events come from the observer `message` hook (`src/runtime/messages.ts`), which reads the POST body through `peekBody` and each answer through `readMessages` in `stream.ts`, the reader tracing also uses. Anonymous events set `$process_person_profile: false`, which posthog-node 5 and 6 both honour as a property.

**Sessionless endpoints keep `notifications/cancelled` away from the engine** (`src/runtime/cancellation.ts`). h3-mcp 0.2.0 keys in-flight requests by legacy session and JSON-RPC id only, so without sessions any caller could abort another's request, modern or legacy, by its id. When the endpoint serves legacy and sessions are off, the same definition-less gate answers the notification after origin and auth; batches containing one get HTTP 400. The body is read within the engine's own limit so the check adds no unbounded pre-auth read. Drop the guard once the pinned engine binds cancellation to the requester's era, session and credential.

**`scopes` gates invocation and application callbacks; static definition metadata stays listed.** Resource-template enumeration/completion and prompt completion check scopes before calling application code; unauthorized enumeration fails `resources/list`, rather than returning a partial list. `requireScopes` (`src/runtime/scopes.ts`) wraps the handler each of the three `[buildDefinition]()` methods pushes, reads `event.context.oauth`, and throws the catalog's `mcp.INSUFFICIENT_SCOPE` (`-32003`, `status: 403`); `settle()` relays that without turning it into an `isError` result. That `status` only reaches the wire on the modern revision — a legacy request gets the same JSON-RPC error inside a `200` stream, as it does for every error — so assert on the code, not the status, unless the test pins an era. It fails closed — scopes on an endpoint with no OAuth refuse every call. `authorize` may return the scopes a user may use instead of `true`: `restrictScopes` narrows `event.context.oauth` to the token's scopes in that list, `requireScopes` then sends no step-up challenge for a scope the list withholds, and `accounts()` applies the same list on its consent page. With OAuth, `createMcpHandler` turns that modern `403` into RFC 6750's `insufficient_scope` challenge (granted plus required scopes, `resource_metadata`) from the scopes `requireScopes` records per event, and adds `scope` from the advertised scopes to h3-mcp's `401` challenge; an `authorize` denial stays a bare `403`. Filtering `tools/list` instead is not available: h3-mcp resolves the handler's options (where the `X-MCP-Tools` filter lives) **before** `checkAuth` populates `event.context.oauth`, and that resolution is synchronous, so no JWT check fits there. The `decorate` plugin hook does run after auth, but only from `handleModernPost`, so it would leave legacy requests ungated while `era` is `dual`. Hiding listings needs a post-auth hook covering both eras upstream in h3-mcp; do not grow a local workaround. Read scopes from `scope` (space-delimited, RFC 6749) and `scp` (string or array, Okta/Entra ID) only — `permissions` is Auth0-specific and was left out on purpose.

**Extensions reach a `mcp()` server through `<dir>/extensions.ts` (formerly `plugins.ts`, still accepted), not through an option** — an `ExtensionPlugin` is a live function and `mcp()` options cross into generated code as JSON. `discoverExtensions` returns *every* match of either name so the caller can refuse an ambiguous pair; `oneRootFile` in `src/module/shared.ts` does that where it can name the route, which also keeps the watcher's `served()` from dying on a misconfiguration. The handler virtual is `async` for the same reason the registry is: a file written after `setup` must be seen at rebuild. The file's default export goes through `defineMcpExtensions` (`src/runtime/plugins.ts`; `defineMcpPlugins` is its deprecated alias), an identity function that exists purely to typecheck it — generated code is its only importer and is not checked with the app. Keep its parameter `readonly (McpExtension | ExtensionPlugin)[]` and **not** a generic: a generic preserves each plugin's `TState` but loses excess-property checking during inference, so a misspelled hook slips through, and nothing reads state through the array anyway (`pluginState` types off the instance). Adding the convention means four places, not one — `discover.ts`, `template.ts` (`renderHandler`'s second argument), `watch.ts` (`couldChangeServed` plus `served`, or creating the file triggers no rebuild), and `report.ts`.

**MCP Events (SEP-3415) is toolkit-owned, not engine-owned.** `defineMcpEvent` pushes into `catalog.events`; `src/runtime/events.ts` turns that into a toolkit `McpExtension` (`io.modelcontextprotocol/events` plus the `events/*` methods) that `createMcpHandler` appends to the engine's `extensions`, so both engines answer identically with no events code of their own; keep protocol logic there, never in an engine. Event types always declare `name` — the registry passes no filename identity for `events/`. Neither engine has a hook for a top-level capability, so `handler.ts` adds the ChatGPT `capabilities.events` to the buffered `server/discover` JSON (`withSketchCapability`); replace that once the engines grow a hook. Poll and webhook are served; push is not. Webhook lives in `src/runtime/webhook.ts` on Web Crypto and `fetch` only, so it stays edge-safe: `defineMcpEvent().emit` validates, then calls the `onEmit` listener each serving endpoint registered, which reads that endpoint's storage (unstorage-shaped, memory by default) and delivers. `emit` makes one attempt in the request; a retryable failure is stored under `pending:` and sent again by `handler.retryEvents()` on a fixed backoff, which the module schedules as a Nitro task (`retryCron`, stripped before the handler options are rendered). Replicas running the task at once can deliver twice; receivers dedupe on `webhook-id`. The same task ends subscriptions to event types the endpoint no longer serves or whose schemas broke (required fields and property types only), with a signed `terminated` envelope that carries its own target, since its subscription is deleted first; `definition.terminate()` does the same for revoked access. Keys are prefixed with the endpoint slug (`webhook.prefix`), so endpoints sharing storage never sweep each other's. A subscription's `cursor` advances only when nothing of it is pending, so it never runs ahead of an undelivered occurrence; event types without `check` always send `null`. The sender refuses private address literals but does not resolve DNS — that needs a pinning `webhook.fetch`.

**Endpoint runtime configuration** lives in an optional `<dir>/index.ts` default-exporting `defineMcpServer({ ... })`. Keep metadata, instructions and authentication callbacks there; keep routing, directory discovery and OAuth metadata mounting in module options. The first root containing an index wins, and its settings override module defaults. Combining index authentication with module authentication or OAuth is an error. Creating or deleting an index triggers a development rebuild.

**Runtime endpoint authentication** uses an explicit `auth: './server/mcp-admin/auth.ts'` module reference. The file default-exports `defineMcpAuth()` with `McpAuthOptions`; callbacks read runtime secrets and receive the current MCP event. Nuxt resolves aliases and project-relative paths before delegation; bare Nitro resolves relative paths from its root. Keep file discovery and let the engine authenticate both eras. Never serialize a callback or read private tokens in build-time configuration. A missing or invalid auth export must fail closed.

**The protocol engine sits behind `McpEngine` (`src/runtime/engine.ts`).** `createMcpHandler` resolves auth, origin and the `X-MCP-Tools` selection, builds a toolkit-owned `McpCatalog` once (each `defineMcp*` pushes an entry whose `call`/`read`/`get` already applies scopes, result coercion and `attachNotify`), and hands both to the engine. `engines/h3-mcp.ts` is the default and owns the #429 cancellation guard; `engines/sdk.ts` (`nitro-mcp-toolkit/engines/sdk`, optional peer `@modelcontextprotocol/server`) is experimental and exports its own `createMcpHandler` over the engine-agnostic `serveWithEngine`; that is what keeps h3-mcp's handler out of an SDK bundle, since the root `createMcpHandler` names the default engine. Both engines are plain object literals so the unused one tree-shakes. Each engine declares what it refuses in `supports` (`McpEngineSupport`: `plugins`, `sessions`, `legacyOnly`; an omitted feature counts as supported), and `serveWithEngine` refuses those options through `assertSupported` with `mcp.UNSUPPORTED_BY_ENGINE` before calling `create`; engines carry no checks of their own. The SDK engine refuses only `plugins`; it serves legacy sessions through `engines/sdk-sessions.ts`, one SDK server and transport per session, finding each request's H3 event by its JSON-RPC id, since a session's server outlives any one request. The SDK's data lives in the dependency-free `engines/sdk-support.ts`, and the table on `apps/docs/content/6.advanced/2.protocol/2.engines.md` is checked against both engines in `test/engines.test.ts`. The SDK engine gates origin/auth itself through `engines/gate.ts`. h3-mcp plugins are typed by their engine and never carry over. **Protocol extensions are toolkit-owned** (`src/runtime/extension.ts`): `defineMcpExtension` declares `id`, `settings`, `methods` and claimed `results`, `createMcpHandler({ extensions })` runs `setup` and passes them in `McpEngineSpec.extensions`, and each engine serves them itself — h3-mcp adapts each into an `ExtensionPlugin` (`toPlugin`), the SDK engine advertises them in `capabilities.extensions`, registers their methods on modern servers only, and checks claimed `resultType`s on `tools/call`. The SDK lifts `inputResponses`/`requestState` off every request's params, so the SDK engine puts them back before calling an extension method. Helpers find the serving endpoint's extensions through `servedExtensions` (keyed by event). `mcpTasks()` (`src/runtime/tasks.ts`) is SEP-2663 on this contract; it sends no `notifications/tasks` yet. An `extensions.ts` array may mix both kinds: the root `createMcpHandler` splits them out of `extensionPlugins`, and the generated SDK handler passes the file as `extensions`, where an h3-mcp plugin fails `assertSupported`. MCP Apps (`h3-mcp/ui`) is not ported. The Vitest `sdk` project reruns the engine-facing test files with the SDK engine aliased in; skip a case there with `onSdk` from `test/helpers/engine.ts` only for a documented engine difference.

**Observability lives above the engine, in observers (`src/runtime/observe.ts`).** `createMcpHandler({ observers })` wraps each definition's catalog entries right after `buildDefinition` adds them (`observeAdded`), and wraps `auth.validate`, `authorize` and the request in `handler.ts`, so every engine reports the same `request` / `operation` / `auth` events without the engine contract changing. With no observers nothing is wrapped. An observer error goes to `console.error` and never fails the request (`safely`). A thrown tool error still becomes an `isError` result, but `results.ts` keeps the original in `thrownErrors` so `end.error` is what the handler threw. The module installs `mcpHooksObserver` on every endpoint, feeding the `mcp:*` Nitro hooks; it resolves `useNitroApp()` / `useNitroHooks()` per call, because Nitro 2 creates its app after route modules load. h3-mcp aborts `event.context.mcp.signal` only when an SSE response stream closes, while the SDK follows the request's signal: both end an operation as `cancelled`. `nitro-mcp-toolkit/evlog` (optional peer `evlog >=2.38.0`, which added `getLogger` and `getRedactConfig`) enriches the request logger evlog's Nitro plugin attaches, or owns one through `createMiddlewareLogger` when there is none; Tracing is built into the runtime, not an observer users add (`src/runtime/tracing.ts`): one SERVER span per JSON-RPC message, read from the POST body (`peekBody`, shared with the cancellation guard) and the response, so lists, `initialize` and refused calls get spans on both engines. It reads the OpenTelemetry global registry (`Symbol.for('opentelemetry.js.api.1')`) instead of importing `@opentelemetry/api`, records nothing without a provider, and writes the `vercel.rpc.*` attributes and outcome rules of Vercel's `mcp-handler`, which Vercel's MCP observability reads. Requests refused by auth get no span; raw user agents are never recorded. `otel()` only types `tracing` options. On the `vercel` preset the module adds `#mcp/vercel-tracing`, a Nitro plugin calling `registerVercelOTel()` from `nitro-mcp-toolkit/vercel`; `@vercel/otel` and its OpenTelemetry peers are dependencies, bundled only there. Keep `@opentelemetry/api` within the SDK packages' peer range (`<1.10` for SDK 2.12). Write `jsonrpc.request.id` and `rpc.status_code` as strings: evlog's OTLP mapping skips numbers.

**Agent feedback lives in `nitro-mcp-toolkit/feedback`; the core only calls into it.** `createMcpHandler({ feedback })` takes the `McpFeedbackFeature` that `feedback()` returns: it adds the feature's tool before definitions resolve (so duplicate names, scopes and observers apply), and wraps every other tool's `call` *after* observers, appending the hint to error results so observers keep the original. A hint is skipped when `X-MCP-Tools` hides the feedback tool. Reports reach observers through the optional `feedback` hook, which `mcpHooksObserver` forwards to `mcp:feedback`. Module options carry only JSON (`webhook`, credentials as `{ env }`), and a server index's own `feedback` replaces the module's. The toolkit collects and delivers; it does not group, deduplicate or escalate reports (agent free text cannot be grouped reliably), so do not add issue-tracker destinations that create an issue per report. The only limit is a per-instance loop guard with no caller identity. Destinations are plain `fetch` calls; keep new ones dependency-free or behind an optional peer.

**OAuth** is a generic resource-server: plain `oauth: { resource, issuer }` on `mcp()`, `defineMcpServer` or `createMcpHandler`, which builds the server with the definitions' scopes (`buildMcpOAuth`); a prepared `createMcpOAuth` server is rebuilt the same way through its `oauthBuild` symbol. **jose loads lazily**: `src/runtime/oauth-jwt.ts` is the only runtime module that imports it (besides the Clerk adapter's `decodeJwt`), and `buildMcpOAuth` reaches it through a dynamic `import()` on the first token it verifies, so configuration errors stay synchronous in `oauth.ts`. Never import `oauth-jwt.ts` statically: the consumer benchmark and the packed tree-shaking test fail when jose is in a chunk that loads without verifying a token. `resource` defaults to the `mcp()` route (module options and index options alike); `createMcpHandler` requires it. A path in `resource`, `issuer` or `jwt.jwks` resolves against `siteOrigin()` (`src/runtime/oauth-url.ts`) when the server is built: site URL env, then Vercel's production or branch domain, then `localhost` in development, otherwise `mcp.UNKNOWN_SITE_ORIGIN`. Never derive it from `Host` or `X-Forwarded-Host`, which the client controls. `betterAuth()` is plain JWT options (`at+jwt`, required `azp`, issuer defaulting to the site origin) and imports nothing from `better-auth`. `issuer` is the single name for advertised authorization servers, the JWT `iss` allowlist and the RFC 8414 proxy (first entry). JWT verification is the default unless only `verify` is given; without `jwt.jwks` the key set is discovered lazily from RFC 8414 then OIDC metadata, whose `issuer` must equal the configured one, and several issuers require `jwt.jwks`. Advertised scopes are the union of declared definition scopes plus `extraScopes`; `scopes` replaces them. No adapter advertises `offline_access`: the MCP specification says resource servers SHOULD NOT, and clients request it from the authorization server's metadata. `McpOAuth.scopes` maps every advertised or declared scope to the definition names requiring it, for consent pages, and `McpOAuth.metadata` is the frozen RFC 9728 document it serves, so a same-app authorization server reads the resolved resource, issuer and scopes instead of deriving them; the object `createMcpOAuth` returns has not seen the definitions yet, so mount the handler's `oauth`, not that object. `createMcpHandler` is overloaded so a handler created with `oauth` types `oauth` as present. Nitro `mcp()` options are JSON only and refuse `verify` and `serviceTokens`; the Nuxt module refuses `oauth` entirely (top level and `servers.<name>`), so Nuxt OAuth lives only in a server's `index.ts`. Connectors (`nitro-mcp-toolkit/oauth/better-auth`, `/clerk`, `/okta`, `/workos`) return plain options, never a prepared server, and accept `serviceTokens` — Clerk infers issuer/JWKS from `CLERK_PUBLISHABLE_KEY` and requires `aud` equal to the MCP resource. WorkOS uses `WORKOS_AUTHKIT_ISSUER` and Connect resource-bound tokens, not AuthKit session tokens. JWTs require `exp`; disabling audience checks requires a custom resource verifier. The module mounts one site-root `/.well-known/oauth-authorization-server` delegate, answered by the first endpoint whose `oauth.authorizationServerHandler` doesn't answer `404` (it always exists, and answers `404` when there is nothing to proxy), whether OAuth came from `mcp()` options or an index; it steps aside when the app has a route file there (Nitro releases disagree on which duplicate route wins), and `createMcpOAuth` never proxies an issuer whose metadata is that same root. A JWKS fetch or parse failure answers `503`, not `401`; refused tokens record a `reason` for `mcp:auth` and the `invalid_token` challenge. Scoped modern calls are refused right after authentication, because h3-mcp streams answers to requests with a progress token and would otherwise commit a `200` first. The package does not mint tokens. Opaque tokens use `verify` in an index or route file.

**`accounts()` is an authorization server, not a resource-server adapter** (`src/runtime/oauth/server.ts`). It returns OAuth options carrying an internal `oauthServer` factory, which `buildMcpOAuth` calls once `resource` and the derived scopes are known; the endpoint becomes its own issuer (`issuer === resource`), and every sealed value carries that `iss`, so nothing issued for one endpoint opens on another. `mcp()` mounts `<route>/oauth/**` and `/.well-known/oauth-authorization-server<route>` for every endpoint; both answer `404` unless the handler has `oauth.routesHandler`. `user` reads the app's own session; upstream providers such as GitHub belong in the app's auth, not here, because each one needs its own scopes, token handling and app types. It is stateless on purpose: clients, codes, tokens, consent and approvals are JWE sealed under one HKDF key per purpose. `secret` may be a function, read on first use, because the Nuxt mirror defaults it to `deriveSecret('@nuxtjs/mcp-toolkit:oauth')`, which is async; bare Nitro reads `NITRO_MCP_OAUTH_SECRET`. Consent comes before sign-in, is remembered per account and client for the scopes granted, and an approval given before sign-in applies only to the exact request and scopes it approved; asking for more scopes shows the page again. Access tokens take their scopes from the grant only, never from `scope`/`scp` on the session `user` returns. Metadata documents and `jwks_uri` go through `fetch` (global by default), which refuses address literals but does not resolve hostnames, as with webhooks. A CIMD client declaring `private_key_jwt` must prove every token request with an RFC 7523 assertion from its `jwks`/`jwks_uri` (`aud` may be the issuer or the token endpoint, as Vercel Connect's is unknown); `jti` is not recorded, so assertions may live at most 5 minutes, and an unreadable document fails closed. A refresh extends the grant's 30 days. Every consent screen renders one sealed `McpConsentRequest`: the built-in page, or the app's own `consent` page through `<route>/oauth/consent`, which answers JSON with no CORS. Refresh-token replay can't be detected without storage, so `authorize` on every call is what cuts a user off.

For Nitro tools with `outputSchema`, plain objects are schema data; full protocol envelopes must use `toolResult()`.

### Nitro 2 adapter

`nitro-mcp-toolkit/module/nitro2` shares module setup with Nitro 3. Only imports from the toolkit runtime and h3-mcp resolve to the internal H3 v2; the host keeps H3 v1. The generated adapter preserves middleware context, headers, request bodies, and runtime facilities. H3 v1 does not cancel a returned web stream when its socket closes, so the adapter relays SSE and cancels its source reader on disconnect.

The Nitro 2 module inlines the toolkit runtime, h3-mcp, its own H3 v2 and jose for tree-shaking. Its matcher covers package specifiers and resolved paths without matching the host's H3 v1. Keeping only dependency paths misses imports behind an external toolkit package. Leaving jose external lets Nitro's tracer copy it even after unused OAuth exports disappear. Packed consumers check that no server loads jose before it verifies a token, that jose is never an external file, and that OAuth still verifies signed tokens on Nitro 2 and 3.

The toolkit notifier lives at `event.context.mcp.notifier`. Preserve the engine's callable `event.context.mcp.notify`, which progress and logging use. `handler.notify` continues to broadcast catalog changes.

### Composition and verification (`nitro-mcp-toolkit`)

`createMcpHandler` accepts readonly tool, resource and prompt collections. Export definitions directly and keep business logic in application services; definition factories are optional. Shared definitions receive the current request context and the serving endpoint's notifier. Never capture a user's identity in a definition shared across requests.

Adapters can supply context by reference through `handler.fetch(request, context)`; each request must have its own context. Definitions accept custom `_meta` for client extensions, with declared `group`, non-empty `tags`, and non-empty `scopes` overriding conflicting metadata. Metadata does not enforce scopes. Module options expose the engine's serializable `session`, `logging`, and `limits` settings; callbacks remain in runtime definitions or plugins.

The benchmark implementation lives in `packages/nitro-mcp-toolkit/benchmarks/catalog.bench.ts`. `pnpm bench:nitro <baseline-ref> [candidate-ref=HEAD]` runs Vitest/Tinybench against committed runtime snapshots with the same installed dependencies, alternating revision order across repeats. Vitest owns timing, statistics and baseline comparisons; keep custom code limited to workloads, revision setup and artifact storage. Native reports, sample counts (not individual samples), environment, config and lockfile are saved under `benchmarks/results/` (ignored) and retained as CI artifacts. Use `HEAD HEAD` to check run variation before interpreting small changes. This isolates source changes; it does not compare dependency upgrades or published bundles. `pnpm test:package` also runs the runtime fixture from `test/fixtures/consumer`; `MCP_TEST_RUNTIMES=deno,bun` adds locally installed runtimes.

`pnpm bench:consumer [ref=HEAD] --profile` builds committed package output in isolated Nitro consumers, records JavaScript/gzip sizes and fresh-process startup samples, and saves server-only HTTP CPU profiles. It uses current installed dependencies; it does not measure npm installation, JWT network verification or deployment cold starts. See `packages/nitro-mcp-toolkit/benchmarks/README.md` for metric definitions and artifact contents.

### Shared definitions and Nuxt integration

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

The 1.0 docs include Nuxt OAuth setup at `/getting-started/oauth`, and retired Code Mode links redirect to migration guidance. Keep examples complete and validate them against generated Nuxt types; document provider-login checks separately from local JWT verification.

Keep substantive documentation examples for typed output and caching. Explain the actual beta API: schema `examples` are JSON Schema annotations, MCP `_meta` is extension metadata, and `_meta.inputExamples` is a custom client convention. Do not present removed convenience options as implemented APIs or remove useful examples merely to shorten a guide.

Resources use `uri` or `uriTemplate`, top-level MIME metadata, and text or contents results. Prompt strings are user messages; explicit messages support other roles. Completion uses explicit prompt `arguments` or resource-template callbacks.

Configure Nuxt endpoints with `mcp.servers`, keyed by logical name. `default` uses the base route; other keys use `<route>/<key>` unless overridden. Each `dir` is relative to every Nuxt layer’s server directory. Earlier roots take priority, with the main app before extended layers.

Code Mode, ambient session/logger/elicitation wrappers, SDK escape hatches, global registry-query helpers, per-definition result caching, and the old provider runtime are removed. Use explicit events, application services, and engine continuation helpers. Built-in MCP Apps remain excluded from the beta.

## Testing

Tests use **Vitest** and are located in `packages/nuxt-mcp-toolkit/test/`.

```bash
# Run all tests
pnpm test

# Watch mode (from module directory)
cd packages/nuxt-mcp-toolkit
pnpm test:watch
```

### Test Structure

- `basic.test.ts` - Core functionality tests
- `tools.test.ts` - Tool definition tests
- `resources.test.ts` - Resource definition tests
- `prompts.test.ts` - Prompt definition tests
- `shared-engine.test.ts` - Modern/legacy Nuxt wiring, layers, auth, context, subscriptions, and disconnects
- `types.test.ts` - Public MCP request types inside the Nuxt host
- `fixtures/` - Mini Nuxt apps used as test fixtures

### Performance in Tests

- Keep `lint`, `typecheck`, and `test` as separate package scripts (don't merge them into one command) so Turborepo can cache and run each independently.
- If a test needs an expensive fixture (building a full app, booting a server), set it up once in `beforeAll`/`afterAll` and share it across the `it()` blocks in that `describe`, rather than rebuilding per test in `beforeEach`/`afterEach`.
- Prefer a fast unit test that imports the function under test directly from `src` over an end-to-end test that goes through a full build, when the two would cover the same logic — it's faster, has accurate coverage (a full build/bundle round-trip breaks source-to-coverage mapping), and doesn't need type-unsafe mocking. Reserve full build/e2e tests for verifying wiring that unit tests can't reach.

### Writing Tests

```typescript
import { describe, it, expect } from 'vitest'
import { setupMcpTest } from './helpers/mcp-setup'

describe('my feature', () => {
  it('should work', async () => {
    const { client } = await setupMcpTest('basic')
    const result = await client.callTool({ name: 'test-tool', arguments: {} })
    expect(result).toBeDefined()
  })
})
```

## Definition of Done

A task is complete when **all** of the following pass:

1. `pnpm lint`, `pnpm typecheck`, `pnpm test` exit 0
2. The change has a matching test (bug fix → failing regression first, then the fix)
3. New public APIs are documented (README and/or the docs site content under `apps/docs/`)
4. A changeset is included for any user-facing change to either package (`pnpm changeset`)
5. Any skill under `apps/docs/skills/` documenting the changed behavior was updated in the same PR

## Boundaries

**Always do:**
- Run lint, typecheck, and test before reporting done
- Follow existing code patterns — read neighboring files before writing new ones
- Add a changeset (`pnpm changeset`) for every user-facing change to `packages/nuxt-mcp-toolkit` or `packages/nitro-mcp-toolkit`
- Keep `AGENTS.md` and the skills under `apps/docs/skills/` in sync with the behavior they document

**Ask first:**
- Adding new dependencies
- Changing package exports (`package.json#exports`) or build config
- Architectural decisions that affect multiple packages (e.g. the definition contract shared between `nuxt-mcp-toolkit` and `nitro-mcp-toolkit`)

**Never:**
- Commit secrets, `.env` files, or API keys
- Skip tests or lint to "fix later"
- Loosen an assertion, widen a type, or delete a test to make it pass — a failing test is a signal; fix the cause
- Add a type workaround (`as unknown as X`, `@ts-ignore`/`@ts-expect-error`, `any`) to silence an error — see [No type workarounds](#general)
- Modify `node_modules/` or generated files (`.nuxt/`, `dist/`)
- Open a PR for a user-facing change without a changeset

## Git & PRs — Local Always OK, Remote on Explicit Instruction

Default: anything that stays on the local clone is fine; anything that touches the remote or GitHub requires an explicit instruction in the task at hand. Don't act on assumption — if the request didn't ask for a push or a PR, prepare the branch locally and stop there.

**OK (local-only, no ask needed):**
- `git branch`, `git checkout`, `git switch`, `git checkout -b` — create and move between branches freely
- `git add`, `git commit` — staging and local commits are fine
- `git status`, `git diff`, `git log`, `git show`, `git stash`, `git restore`, `git reset` (local only) — read and rearrange the working tree
- `gh pr view`, `gh pr list`, `gh pr diff`, `gh issue view`, `gh run view` — read-only GitHub queries

**OK when explicitly asked (in the current task):**
- `git push -u origin <feature-branch>` — push a feature branch you just prepared
- `git push --force-with-lease origin <feature-branch>` — only on a feature branch you authored, after a clean rebase
- `gh pr create --base main --head <feature-branch>` — open a PR
- Write a PR title (Conventional Commits, see above) and a factual PR body

**Never (no exceptions, even when asked):**
- Push directly to `main` — always goes through a PR
- `git push --force` without `--with-lease`, `git push --tags`
- `gh pr merge`, `gh pr close`, `gh release create` — releases are automated (see [Releasing](#releasing))

## MCP Reference Documentation

### Official MCP Resources

- **MCP Introduction**: https://modelcontextprotocol.io/docs/getting-started/intro
- **MCP Specification**: https://spec.modelcontextprotocol.io/
- **MCP TypeScript SDK**: https://github.com/modelcontextprotocol/typescript-sdk
- **MCP Server Guide**: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/server.md

### Module Documentation

- **Full Documentation**: https://mcp-toolkit.nuxt.dev
- **Installation Guide**: https://mcp-toolkit.nuxt.dev/getting-started/installation
- **Tools Guide**: https://mcp-toolkit.nuxt.dev/tools/overview
- **Resources Guide**: https://mcp-toolkit.nuxt.dev/resources/overview
- **Prompts Guide**: https://mcp-toolkit.nuxt.dev/prompts/overview

### MCP Core Concepts

**Tools** are functions that AI assistants can call:
- Accept input parameters validated with Zod
- Return structured results (text, images, or embedded resources)
- Can have annotations for behavior hints

**Resources** provide access to data via URIs:
- Static resources: single URI
- Resource templates: URI patterns with placeholders
- Can return text or binary content

**Prompts** are reusable message templates:
- Accept dynamic arguments
- Return structured messages for AI assistants
- Can include multiple messages in a conversation format

### SDK Version

The runtime uses pinned `h3-mcp` through `nitro-mcp-toolkit`; SDK v1 is only a legacy-client test dependency. Protocol behavior belongs in the shared engine.

## Key Files

| File | Description |
|------|-------------|
| `packages/nuxt-mcp-toolkit/src/module.ts` | Main module entry point |
| `packages/nuxt-mcp-toolkit/src/runtime/server/handler.ts` | MCP HTTP handler |
| `packages/nitro-mcp-toolkit/src/runtime/` | Shared definitions |
| `packages/nitro-mcp-toolkit/src/module/` | Shared file discovery |
| `packages/nuxt-mcp-toolkit/src/runtime/server/types/` | TypeScript type definitions |

## Troubleshooting

### Common Issues

1. **Types not available**: Run `pnpm dev:prepare` to generate type stubs
2. **Changes not reflected**: Restart the dev server after modifying module code
3. **Test failures**: Ensure fixtures have `node_modules` (run `pnpm install` in fixture dirs if needed)

### MCP Inspector

The module includes a built-in inspector in Nuxt DevTools for debugging MCP definitions. Access it via the DevTools **MCP Inspector** tab when running in development mode; it opens in a new browser tab.

## Agent Skills

This repository includes agent skills for AI-assisted MCP server development.

### Available Skills

| Skill | Description |
|-------|-------------|
| `skills/manage-mcp` | Setup, create, review, troubleshoot, and test MCP servers in Nuxt |

### Skill Structure (in this repo)

Skills live under the documentation app and are published with the docs site:

```
apps/docs/skills/
└── manage-mcp/
    ├── SKILL.md              # Main skill instructions
    └── references/
        ├── middleware.md     # Middleware patterns & examples
        ├── tools.md          # Tool examples
        ├── resources.md      # Resource examples
        ├── prompts.md        # Prompt examples
        ├── testing.md        # Testing guide with Evalite
        └── troubleshooting.md # Troubleshooting guide
```

[Docus](https://docus.dev) serves them at `/.well-known/skills/` on the deployed docs (see [Agent Skills in Docus](https://docus.dev/en/ai/skills)).

### Using Skills

Skills follow the [Agent Skills](https://agentskills.io/) specification. Compatible agents (Cursor, Claude Code, etc.) can discover and use these skills automatically.

Install from production documentation (recommended):

```bash
npx skills add https://mcp-toolkit.nuxt.dev
```

Discovery catalog: [https://mcp-toolkit.nuxt.dev/.well-known/skills/index.json](https://mcp-toolkit.nuxt.dev/.well-known/skills/index.json)

## When Stuck

- Unsure about a design decision → read the relevant section of this file before guessing; several sections above document *why*, not just *what*
- Unclear requirements → ask a clarifying question before making large speculative changes

## Feedback & Self-Maintenance

**This file is living documentation — keep it true.** If it contradicts the repo (a command that doesn't exist, a path that moved, a described workflow that isn't real), flag it and propose the fix, even if unrelated to the current task. Update it when you encounter:
- A recurring mistake or easy-to-get-wrong pattern
- Explicit guidance from the maintainer
- A new convention that should be applied consistently

A correction is a few lines, not a rewrite — keep this file lean.

The Nuxt integration builds the Nitro toolkit before generating types. Its public H3 types import `h3/generic` so Nuxt’s H3 v1 alias cannot change the MCP callback’s web request type. The composed-route adapter preserves the host context by reference and relays disconnects; do not replace it with a context copy.

Input helpers publish `h3/generic` event signatures, including signed-state codecs. The test client requires only a request-to-response fetch function, independently of host context types.
