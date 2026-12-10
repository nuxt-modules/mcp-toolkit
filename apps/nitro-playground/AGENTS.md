# Nitro playground

Rules for `apps/nitro-playground`. They add to the root `AGENTS.md`.

- `pnpm dev:nitro` serves an inspector on port 3030 for the `/mcp` and `/admin/mcp` endpoints; prefer it to `pnpm probe:nitro`, the same thing as a CLI.
- The inspector (`public/inspector.js`) speaks MCP over plain `fetch`, with no SDK, so it fails when the HTTP surface regresses. Keep it dependency-free and keep bearer tokens in memory only.
- The app imports the toolkit by its public specifier with no alias, so a broken `exports` map fails here. `dev:nitro` runs `obuild --stub` first, which leaves stubs in the toolkit's `dist`: run `pnpm build:nitro` before publishing or measuring bundle size.
- This app is what proves a real `nitro.config.ts` can import the module. The package's own e2e fixture passes `mcp()` to `createNitro` instead, because Nitro's config loader would transform `src/module` a second time and break coverage.
