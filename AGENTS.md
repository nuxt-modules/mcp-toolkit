# AGENTS.md

Nuxt MCP Toolkit lets apps serve [Model Context Protocol](https://modelcontextprotocol.io) servers by dropping definition files into a directory. It is a pnpm and Turborepo monorepo with two published packages:

- `packages/nitro-mcp-toolkit`: the shared runtime (definitions, engines, OAuth, observers) and the Nitro module that discovers definitions. Most code and tests live here.
- `packages/nuxt-mcp-toolkit`: `@nuxtjs/mcp-toolkit`, the Nuxt 4.6+ module that delegates to the shared runtime.
- `apps/docs`: the docs site (mcp-toolkit.nuxt.dev) and the published `manage-mcp` agent skill.
- `apps/playground`: a full Nuxt example app. `apps/mcp-starter`: the minimal template readers scaffold on its own with giget; keep it self-contained (see its `README.md`). `apps/nitro-playground`: a bare Nitro v3 app with an MCP inspector.

A directory's own `AGENTS.md` adds to this one; read it before changing files there.

## Commands

The repo pins Node in `.node-version` and pnpm in `packageManager`. Run from the root unless noted:

- `pnpm install`, then `pnpm dev:prepare` (type stubs; required before the first run and after module changes that affect types).
- `pnpm lint`, `pnpm typecheck`, `pnpm test`: the checks CI runs. `pnpm lint:fix` fixes formatting.
- One test file: `pnpm exec vitest run test/scopes.test.ts` from the package directory. In `packages/nitro-mcp-toolkit`, add `--project sdk` to rerun it on the SDK engine.
- `pnpm test:package`: packs the Nitro package and checks real consumers.
- `pnpm dev` (playground), `pnpm dev:docs`, `pnpm dev:starter` (run `pnpm build:module` first), `pnpm dev:nitro` (inspector on port 3030), `pnpm probe:nitro`.
- `pnpm build`, `pnpm build:module`, `pnpm build:nitro`, `pnpm build:docs`.
- `pnpm eval` / `pnpm eval:ui`: the docs site's Evalite evals.
- `pnpm bench:nitro` and `pnpm bench:consumer`: see `packages/nitro-mcp-toolkit/benchmarks/README.md`.

## Branches and scope

- `main` carries 1.x; open pull requests against it. Open 0.x fixes against `v0`. The `v1` branch is retired.
- Commits carry no `Co-Authored-By`, Amp thread or other agent trailers.
- 1.0 removed built-in MCP Apps (`defineMcpApp`, `useMcpApp`, the `/app` export, `app/mcp` discovery, Vue widget bundling), Code Mode, protocol-session helpers, SDK escape hatches and the old provider runtime. Do not restore or wrap them for compatibility; App handlers become regular `server/mcp/tools` definitions. Legacy client support belongs in the shared engine.
- The runtime targets the current published MCP specification, presently `2026-07-28`. Do not claim full specification or client compatibility without tests of the packed framework consumers.

## Releasing and changesets

- Every user-facing change to a published package (public API, feature, fix, breaking change) needs a changeset: run `pnpm changeset` and commit the `.changeset/*.md` file with the code. Changes confined to `apps/*` or repo tooling need none. For the rare package change with nothing to announce, run `pnpm changeset add --empty`.
- Bump `patch` for fixes, `minor` for features and `major` for breaking changes on `main`; on `v0` a breaking change is `minor`. Write the description for consumers, matching the tone of existing changesets.
- Merging changesets makes the `release` workflow open a "Version Packages" PR; merging that PR publishes both packages. `main` is in Changesets prerelease mode with the `beta` tag, and `scripts/release-channel.ts` refuses any other branch or prerelease tag. `v0` publishes with `--tag 0x` so 0.x never takes `latest` back; npm refuses `0.x` as a tag.
- Both packages publish through npm trusted publishing, from two npm accounts, with no token. A new package needs its own trusted publisher on npmjs.com before its first release. A `404 Not Found` on publish means the OIDC exchange failed and npm refused the fallback credentials.

## Commits and PR titles

- PR titles and commits follow Conventional Commits, linted by `.github/workflows/semantic-pull-request.yml`. The subject starts lowercase: `feat: add stream server`.
- Scopes: `deps`, `docs`, `module` (`@nuxtjs/mcp-toolkit`), `nitro` (`nitro-mcp-toolkit`), `playground`. Omit the scope for CI, root tooling, or changes to both packages.
- A new scope goes in both the workflow and `.github/pull_request_template.md`, alphabetically, in a PR before the first one that uses it: validation reads the base branch's list.

## Code style

- TypeScript everywhere. Schemas are complete Standard Schema objects; examples and tests use Zod.
- No `as unknown as X`, `@ts-ignore`, `@ts-expect-error` or `any` to silence a type error. Restructure the code instead, and ask before reaching for a cast.
- Comment only non-obvious rationale, in one or two lines.
- Keep each package on its ecosystem's tooling: the Nuxt package, docs and playground use `nuxt-module-build` and ESLint with `@nuxt/eslint-config`; the Nitro package uses `obuild`, `oxlint` and `oxfmt`.
- Before adding a hook system, cache or router, use what the dependency tree already has, such as `hookable`, `ohash` or `rou3`.
- No defensive checks the surrounding file does not have, no empty `catch` or `?? default` that hides a bug, no unrequested options, and no old code path kept beside its replacement.
- Prose (test names, error messages, changesets, PR bodies) is factual and plain: no emoji, superlatives or filler.

## Tests

- Keep `lint`, `typecheck` and `test` as separate package scripts so Turborepo caches each.
- Build an expensive fixture (a full app, a server) once per `describe` in `beforeAll`, not per test.
- Prefer a unit test importing from `src` over a full-build test covering the same logic; build round-trips break coverage mapping. Use e2e only for wiring units cannot reach.

## Definition of done

1. `pnpm lint`, `pnpm typecheck` and `pnpm test` exit 0.
2. The change has a matching test; a bug fix has a regression test that failed first.
3. New public APIs are documented in `apps/docs/content`, and in the package README when it lists them.
4. A user-facing package change has a changeset.
5. `apps/docs/skills/manage-mcp` is updated when the change alters behavior it documents.

## Boundaries

- Ask before adding a dependency, changing a package's `exports` or build config, or changing the definition contract shared by both packages.
- Never commit secrets or `.env` files, edit `node_modules/` or generated files (`.nuxt/`, `dist/`), or loosen, skip or delete a test to make it pass.
- Never push to `main` or `v0`, push with `--force` (use `--force-with-lease` on your own branch), or push tags. Pushing a branch or opening a PR needs an explicit request in the current task; local git work does not.
- Never run `gh pr merge`, `gh pr close` or `gh release create`, merge a version PR, enter or exit prerelease mode, or dispatch a release.

## Updating AGENTS.md files

These files hold only what an agent cannot learn from the code, tests, docs or git history and would otherwise get wrong: commands, hard repo rules, and invariants whose violation fails silently or late. Most PRs change no `AGENTS.md`.

- Edit one when the change makes a line false (a renamed file, a removed command, a dropped workaround). Fix the line or delete it.
- Add a line only for a mistake an agent made or would plausibly make that no test, type or lint rule catches. Write it as one short bullet in the `AGENTS.md` of the directory it governs, and prefer a test or lint rule when one can enforce it.
- Never add how a feature works, which files implement it, or why a PR did what it did. That belongs in the code, its tests, the docs page or the changeset.
- When you add a line, look for one to remove: a rule now enforced by a test, a workaround that was dropped, or a line nobody needs.
