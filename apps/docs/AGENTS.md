# Documentation site

Rules for `apps/docs`. They add to the root `AGENTS.md`.

## Versions

- Each version in `shared/utils/versions.ts` is served under its own prefix (`/0.x`, `/1.x`). `LOCAL_DOCS_BRANCH` names the version read from this checkout; every other version is cloned from its branch's `apps/docs/content` at build time, so 0.x pages come from `v0`.
- Write internal links without a version prefix; the build adds it.
- Docs app changes, including the landing page `content/index.md`, land on `main` only. A push to `v0` does not rebuild the site: redeploy `main` after changing 0.x pages.
- Preview another version's checkout with `DOCS_CONTENT_1X=/path/to/apps/docs/content pnpm dev` from `apps/docs`; Turbo's strict env mode drops the variable under `pnpm dev:docs`.
- Redirects for moved pages live in `nuxt.config.ts`.

## Content

- Keep examples complete and check them against generated Nuxt types.
- Document only APIs that exist. Do not shorten a guide by removing useful examples.

## Agent skill

- `skills/manage-mcp` is the published skill for people building MCP servers with the toolkit, served at `/.well-known/skills/` and `/<version>/.well-known/skills/`. Update `SKILL.md` or the matching `references/` file in the same PR as a change to behavior it documents.
- Link every reference directly from `SKILL.md`, and keep `SKILL.md` under 500 lines.
