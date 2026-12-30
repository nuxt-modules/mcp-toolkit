# Nuxt MCP Starter

A Nuxt 4.7 or later app with one tool, one resource, and one prompt, using explicit imports from `@nuxtjs/mcp-toolkit/server`.

## Copy the template

```sh
npx giget@latest gh:nuxt-modules/mcp-toolkit/apps/mcp-starter my-nuxt-mcp
cd my-nuxt-mcp
pnpm install
pnpm dev
```

The template depends on the `@nuxtjs/mcp-toolkit` 1.0 beta and Nuxt 4.7 or later; `package.json` is the source of truth for both versions. For the 0.x template, copy from the `v0` branch (`…/apps/mcp-starter#v0`).

The site serves at `http://localhost:3000`; connect an MCP client to `http://localhost:3000/mcp`. See [connection](https://mcp-toolkit.nuxt.dev/getting-started/connection) and [OAuth](https://mcp-toolkit.nuxt.dev/getting-started/oauth). Configure authentication before exposing private data.

## Develop inside this monorepo

The root workspace override selects the local package. Prepare and build the module before starting the consumer so its public server exports exist:

```sh
pnpm install
pnpm dev:prepare
pnpm build:module
pnpm dev:starter
```

## Explore the definitions

| Kind | Name | Purpose |
| --- | --- | --- |
| Tool | `ping` | Echo and health check |
| Resource | `starter-info` | Explain where definitions belong |
| Prompt | `iterate` | Bootstrap an assistant conversation |

Add files under `server/mcp/{tools,resources,prompts}`. Use complete schemas for inputs and outputs; omit empty input schemas. Deploy with a Nitro server, and test production authentication and streaming timeouts on the intended host.
