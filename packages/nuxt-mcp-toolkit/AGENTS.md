# @nuxtjs/mcp-toolkit

Rules for the Nuxt module. They add to the root `AGENTS.md`; the shared runtime's rules are in `packages/nitro-mcp-toolkit/AGENTS.md`.

## Module

- The module delegates to the Nitro toolkit's definitions and runtime; keep runtime behavior there, not here. It requires Nuxt 4.6 or later.
- Every Nitro runtime subpath has a one-line `export *` mirror under the same name here, except `oauth/accounts`, which adds the Nuxt secret default. `test/surface.test.ts` fails when they drift; list the optional peers a new subpath needs.
- Apps import generated servers from `@nuxtjs/mcp-toolkit/servers`, because strict pnpm hides `nitro-mcp-toolkit` from the app. Its types live in `types/mcp-toolkit-servers.d.ts`; keep that file apart from `types/mcp-servers.d.ts`, which the Nitro module writes to the same directory.
- The shared runtime's public types import `H3Event` from `h3/generic`, so Nuxt's H3 v1 alias cannot change the MCP event's type; `test/types.test.ts` checks them inside a Nuxt host.
- The composed-route adapter passes the host context by reference and relays disconnects. Do not replace it with a context copy.
- The module refuses `oauth` in its options; Nuxt OAuth lives in a server's `index.ts`.
- In examples and fixtures, omit `inputSchema` for a definition without arguments instead of passing an empty `z.object({})`.

## Tests

- `pnpm test` from the root builds first. When you run `vitest` in this package directly, run `pnpm build:module` before it: `pnpm dev:prepare` leaves stubs in `dist`.
- Suites build the mini Nuxt apps in `test/fixtures/`. Follow `test/basic.test.ts`: `setup({ rootDir })` from `@nuxt/test-utils/e2e` once per `describe`, then `createMcpTestClient` from `nitro-mcp-toolkit/testing`. Add cases to an existing fixture before creating one, since each fixture is a full Nuxt build.
