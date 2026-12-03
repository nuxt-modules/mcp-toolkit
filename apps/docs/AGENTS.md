# Documentation site

Rules for `apps/docs`. They add to the root `AGENTS.md`.

## Versions

Built with Nuxt Content. The site is versioned like nuxt.com: each version in `apps/docs/shared/utils/versions.ts` is served under its own prefix (`/0.x`, `/1.x`) from its own collection. The site deploys from `main`, and `v1` carries the same docs app so its pull request previews match it, adapted only where its module's API differs (the docs' own `server/mcp` definitions and MCP discovery settings). `LOCAL_DOCS_BRANCH` in `versions.ts` names the branch the file is on: that version is read from the checkout, and every other version is cloned from its branch's `apps/docs/content` at build time. 1.0 pages are written on `v1` with unprefixed internal links, which the build prefixes. Docs app changes land on `main`, and reach `v1` by merging `main` into it; the landing page (`content/index.md`) is part of the app, not of a version. Preview another version's local checkout with `DOCS_CONTENT_1X=/path/to/apps/docs/content pnpm dev` from `apps/docs` (Turbo's strict env mode drops it under `pnpm dev:docs`). Redirects for moved pages live in `apps/docs/nuxt.config.ts`. Agent output is versioned the same way: `/<version>/llms-full.txt` and `/<version>/.well-known/skills/` serve each branch's pages and `apps/docs/skills`, while the unprefixed `/llms-full.txt` and `/.well-known/skills/` serve the default version.

## Content

The 1.0 docs include Nuxt OAuth setup at `/getting-started/oauth`, and retired Code Mode links redirect to migration guidance. Keep examples complete and validate them against generated Nuxt types; document provider-login checks separately from local JWT verification.

Keep substantive documentation examples for typed output and caching. Explain the actual beta API: schema `examples` are JSON Schema annotations, MCP `_meta` is extension metadata, and `_meta.inputExamples` is a custom client convention. Do not present removed convenience options as implemented APIs or remove useful examples merely to shorten a guide.

The docs' own MCP server lives in `server/mcp/`: tools (`list-pages`, `get-page`) and prompts (`create-tool`, `troubleshoot`, …). `pnpm eval` runs its Evalite evals.

## Agent skill

`skills/manage-mcp` is the published skill for people building MCP servers with the toolkit. Docus serves `skills/` at `/.well-known/skills/` (and `/<version>/.well-known/skills/`), and users install it with `npx skills add https://mcp-toolkit.nuxt.dev`. When a change alters behavior the skill documents, update `SKILL.md` or the matching file in `references/` in the same PR. Keep every reference linked directly from `SKILL.md`, and keep `SKILL.md` under 500 lines.
