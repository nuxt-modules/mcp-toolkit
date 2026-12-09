# AGENTS.md

Nuxt MCP Toolkit lets apps serve [Model Context Protocol](https://modelcontextprotocol.io) servers by dropping definition files into a directory. It is a pnpm and Turborepo monorepo with two published packages:

- `packages/nitro-mcp-toolkit`: the shared runtime (definitions, engines, OAuth, observers) and the Nitro module that discovers definitions. Most code and tests live here. Its rules are in `packages/nitro-mcp-toolkit/AGENTS.md`.
- `packages/nuxt-mcp-toolkit`: `@nuxtjs/mcp-toolkit`, the Nuxt 4.6+ module that delegates to the shared runtime. Rules in `packages/nuxt-mcp-toolkit/AGENTS.md`.
- `apps/docs`: the docs site (mcp-toolkit.nuxt.dev) and the published `manage-mcp` agent skill. Rules in `apps/docs/AGENTS.md`.
- `apps/playground`: a full Nuxt example app. `apps/mcp-starter`: the minimal template readers scaffold on its own with giget (keep it self-contained; see its `README.md`). `apps/nitro-playground`: a bare Nitro v3 app with an MCP inspector (rules in its `AGENTS.md`).

Each directory's `AGENTS.md` adds to this one; read it before changing files there.

## Commands

The repo pins Node in `.node-version` and pnpm in `packageManager`. Run from the root unless noted:

- `pnpm install`, then `pnpm dev:prepare` (generates type stubs; required before the first run, and again after changing module code that affects types).
- `pnpm lint`, `pnpm typecheck`, `pnpm test`: the checks CI runs. `pnpm lint:fix` fixes formatting.
- One test file: `pnpm exec vitest run test/scopes.test.ts` from the package directory. In `packages/nitro-mcp-toolkit`, add `--project sdk` to rerun it on the SDK engine (`MCP_TEST_ENGINE=sdk`).
- `pnpm test:package`: packs the Nitro package and checks real consumers.
- `pnpm dev` (playground), `pnpm dev:docs`, `pnpm dev:starter` (run `pnpm build:module` first), `pnpm dev:nitro` (inspector on port 3030), `pnpm probe:nitro`.
- `pnpm build`, `pnpm build:module`, `pnpm build:nitro`, `pnpm build:docs`.
- `pnpm eval` / `pnpm eval:ui`: the docs site's Evalite evals.
- `pnpm bench:nitro` and `pnpm bench:consumer`: see the Nitro package's `AGENTS.md`.

## Branches

1.0 work targets `v1`, the integration branch, with small dependent PRs following [the rollout plan](.github/V1_ROLLOUT.md). Stable 0.x work continues on `main`. Do not open the integration branch or its stack against `main` before GA; CI rejects that route.

Open pull requests for 1.0 work against `v1` (`gh pr create --base v1`). Commits on `v1` carry no `Co-Authored-By`, Amp thread, or other agent trailers.

Built-in MCP Apps are excluded from the 1.0 beta: do not restore `defineMcpApp`, `useMcpApp`, the `/app` package export, `app/mcp` discovery, or Vue widget bundling from the prototype. Move server-side App handlers into regular `server/mcp/tools` definitions. General metadata, resources, and plugins remain supported; a later Apps integration requires its own review.

The 1.0 migration targets the current published MCP specification, presently `2026-07-28`; verify the revision before release. Audit old Nuxt APIs before porting them, following the keep/replace/remove decisions and compatibility gate in [the rollout plan](.github/V1_ROLLOUT.md#specification-alignment). Retire Code Mode, protocol-session helpers, SDK escape hatches, and the old provider runtime instead of wrapping them for API compatibility. Legacy client support belongs in the shared engine; it does not require preserving obsolete toolkit APIs. Do not advertise full specification or client compatibility without tests of the packed framework consumers.

## Releasing and changesets

Both published packages go through the same flow: add a changeset, merge, and the `release` workflow opens a "Version Packages" PR; merging that PR publishes to npm and creates a GitHub Release per package. `main` publishes stable 0.x versions under `latest`, while `v1` publishes `1.0.0-beta.N` under `beta`. Breaking changes on the stable 0.x line use `minor` changesets; the 1.0 stack uses `major` changesets.

`v0` is cut from `main` for 0.x maintenance after 1.0. It runs its own copy of the release workflow and publishes with `--tag 0x`, so a 0.x patch never takes `latest` back from 1.x; npm refuses `0.x` as a tag because it is a semver range. Until the 1.0 cutover, 0.x fixes still land on `main`, which owns `latest`; after it, open them against `v0`.

`v1` is in Changesets prerelease mode with the `beta` tag, and its Changesets base branch is `v1`. The release workflow runs automatically after merges into `main` or `v1`: pending changesets open a version PR against that branch, and merging the version PR publishes its packages. Do not merge a version PR, enter or exit prerelease mode, or dispatch a release without the maintainer's explicit instruction. The foundation activates beta mode and includes major changesets for both packages; versions change in the generated version PR.

**Every user-facing change to a published package needs a changeset.** Before opening a PR that touches `packages/nuxt-mcp-toolkit` or `packages/nitro-mcp-toolkit`, run `pnpm changeset` and commit the generated `.changeset/*.md` file alongside the code.

- **When to add one:** any change that affects the public API, adds a feature, fixes a bug, or introduces a breaking change in either package.
- **When you can skip:** changes confined to `apps/*` (docs, playground, mcp-starter, nitro-playground) or repo tooling (CI config, lint config, test refactors) that don't touch a published package.
- **Bump type:** `patch` for fixes, `minor` for features. On `main`, both packages remain pre-1.0 (`0.x`), so a breaking change is also `minor`. The 1.0 migration on `v1` uses `major` changesets to target `1.0.0-beta.N`.
- **Description:** write from the consumer's perspective — what changed and how to use it. Look at existing files in `.changeset/` for tone and depth.

A PR without a changeset for a user-facing change should not be merged. For the rare change that genuinely needs no release note, run `pnpm changeset add --empty`.

`prepack` runs `obuild` in the Nitro package and `nuxt-module-build` in the Nuxt package, so a stale `dist` can never be published, which matters because `dev:prepare` leaves stubs there.

**Both packages publish through npm trusted publishing, with no npm token.** They belong to two npm accounts (the Nuxt org owns `@nuxtjs/mcp-toolkit`, a personal account owns the unscoped `nitro-mcp-toolkit`), and each has a trusted publisher for `nuxt-modules/mcp-toolkit` and `release.yml` configured on npmjs.com. `pnpm publish` exchanges the job's OIDC token (`id-token: write`) for a per-package token, so one `changeset publish` covers both accounts. A new package needs its own trusted publisher before its first release. When the exchange fails, pnpm only warns and falls back to configured credentials; with none configured, the `PUT` comes back `404 Not Found`, npm's way of saying "not authorized". That 404 is how the rejected `NPM_TOKEN_ALPHA` granular token broke `nitro-mcp-toolkit@0.5.0`.

## Commits and PR titles

PR titles and commits follow [Conventional Commits](https://conventionalcommits.org). The CI source of truth is `.github/workflows/semantic-pull-request.yml` (lints PR titles via `amannn/action-semantic-pull-request`); `.github/pull_request_template.md` mirrors the same lists for contributors.

- **Subject must not start with an uppercase letter.** `feat: add stream server` ✓ — `feat: Add stream server` ✗.
- **Current scopes:** `deps`, `docs`, `module`, `nitro`, `playground`. Use `module` for `@nuxtjs/mcp-toolkit` changes and `nitro` for `nitro-mcp-toolkit` changes; omit the scope for cross-cutting changes (CI, root tooling, anything touching both packages).
- **When you add a new scope**, add it to **both** `.github/workflows/semantic-pull-request.yml` and `.github/pull_request_template.md`, in alphabetical order. Title validation reads the base branch's scope list, so a scope introduced in the same PR that uses it won't validate — register it in a preceding PR, or omit the scope on the introducing PR.

## Code style

- **TypeScript** for all code. Schemas are complete Standard Schema objects; examples and tests use Zod (`z` from `zod`).
- Run `pnpm lint:fix` before committing.
- **No type workarounds.** Never use `as unknown as X`, `@ts-ignore`/`@ts-expect-error`, or `any` to silence a type error. If a type genuinely can't be named (e.g. an unexported upstream type), restructure the code so it isn't needed — plain functions/objects over library helpers when the helper's return type isn't portable, explicit local types, or an issue upstream. Ask before reaching for a cast.
- **Comments are the exception, not the default.** Don't add comments that restate what the code does, header/banner comments on every function, or long comment blocks explaining a workaround — instead avoid needing the workaround. Only comment genuinely non-obvious rationale ("why", not "what"), and keep it to one or two lines.
- **Match the ecosystem a package sits on.** `packages/nuxt-mcp-toolkit`, `apps/docs`, and `apps/playground` stay on Nuxt-ecosystem tooling (`nuxt-module-build`, ESLint + `@nuxt/eslint-config`), since that's what their users/contributors expect. `packages/nitro-mcp-toolkit` sits directly on `nitro`/`h3` with no Nuxt in between, so it uses that ecosystem's own tooling instead: `obuild` for building and `oxlint` + `oxfmt` for linting/formatting (config in `.oxlintrc.json` / `.oxfmtrc.json`). Don't mix conventions within a single package, but different packages can follow different ecosystems when that's genuinely what they're built on.
- **Reuse what's already a dependency.** Before adding a bespoke hook/event system, cache layer, router, etc., check whether a package already in the dependency tree (e.g. `hookable`, `ohash`, `rou3` via `nitro`/`h3`) covers the need — it's free to use and matches the ecosystem's own conventions.
- **No gratuitous defensive code.** Don't add try/catch, null checks, or input validation the surrounding file doesn't have — especially on paths already validated upstream (e.g. Zod-validated tool/resource/prompt input). Match the file's level of paranoia.
- **No silent fallbacks.** No empty `catch`, no `?? default` that masks a bug. If something can fail, let it fail loudly or handle it explicitly.
- **No speculative code.** No unrequested options or parameters, no "just in case" branches, no keeping an old code path alongside a new one. Delete dead code.
- **Prefer deleting and simplifying over working around.** If a fix needs a workaround, question the design before adding the workaround.
- **This extends to prose too**: test names, error messages, changeset descriptions, PR bodies. Factual and plain — no emoji, no superlatives, no filler.

## Tests

- Keep `lint`, `typecheck`, and `test` as separate package scripts (don't merge them into one command) so Turborepo can cache and run each independently.
- If a test needs an expensive fixture (building a full app, booting a server), set it up once in `beforeAll`/`afterAll` and share it across the `it()` blocks in that `describe`, rather than rebuilding per test in `beforeEach`/`afterEach`.
- Prefer a fast unit test that imports the function under test directly from `src` over an end-to-end test that goes through a full build, when the two would cover the same logic — it's faster, has accurate coverage (a full build/bundle round-trip breaks source-to-coverage mapping), and doesn't need type-unsafe mocking. Reserve full build/e2e tests for verifying wiring that unit tests can't reach.

## Definition of done

A task is complete when all of the following hold:

1. `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0.
2. The change has a matching test; for a bug fix, a regression test that failed first.
3. New public APIs are documented in `apps/docs/content` (and the package README when it lists them).
4. A user-facing change to either package has a changeset.
5. `AGENTS.md` files and `apps/docs/skills/manage-mcp` describing the changed behavior are updated in the same PR.

## Boundaries

Ask first before adding a dependency, changing a package's `exports` or build config, or changing the definition contract shared by both packages.

Never:

- Commit secrets, `.env` files, or API keys.
- Loosen an assertion, widen a type, skip, or delete a test to make it pass; fix the cause.
- Edit `node_modules/` or generated files (`.nuxt/`, `dist/`).
- Push to `main` or `v1` directly, push with `--force` (use `--force-with-lease` on your own feature branch), or push tags.
- Run `gh pr merge`, `gh pr close`, or `gh release create`; merge a version PR; enter or exit Changesets prerelease mode; or dispatch a release. Releases are automated.

Local git work (branches, commits, stashes, resets) needs no approval. Pushing a branch or opening a PR needs an explicit request in the current task.

## Keeping this file true

When this file or a scoped `AGENTS.md` contradicts the repo (a missing command or path, a workflow that changed), fix it in the same change, or flag it if it is unrelated. Add a rule only for a mistake that recurred or a decision the code cannot show, and put it in the `AGENTS.md` of the directory it governs.
