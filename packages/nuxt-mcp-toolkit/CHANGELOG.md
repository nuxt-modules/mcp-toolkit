# @nuxtjs/mcp-toolkit

## 0.24.6

### Patch Changes

- [#486](https://github.com/nuxt-modules/mcp-toolkit/pull/486) [`680b128`](https://github.com/nuxt-modules/mcp-toolkit/commit/680b128ee42e0675c426843ac15f7179b6a5ef9e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Send `useMcpElicitation()` requests on the stream of the request being handled, so `form()`, `confirm()` and `url()` no longer hang. They previously went to the client's standalone SSE stream, which the client opens only after `connect()` returns, and which a client may not open at all: a request sent before that stream existed was dropped, and the tool call waited until it timed out.

## 0.24.5

### Patch Changes

- [#438](https://github.com/nuxt-modules/mcp-toolkit/pull/438) [`3d2ec30`](https://github.com/nuxt-modules/mcp-toolkit/commit/3d2ec3065834f93d1e737efc8b213bc4346666a2) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Declare `@nuxt/devtools-kit` as a dependency. The development-only DevTools launcher imports it, and with pnpm's strict layout an app could not resolve it from the module, so `nuxt dev` reported `Cannot find package '@nuxt/devtools-kit'` and the MCP Inspector tab never appeared.

## 0.24.4

### Patch Changes

- [#418](https://github.com/nuxt-modules/mcp-toolkit/pull/418) [`8a94b32`](https://github.com/nuxt-modules/mcp-toolkit/commit/8a94b3289de1f31c72a832f95112799d251005d8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The module only aliases `h3` to the copy `nitropack` uses when Nuxt builds the server with Nitro v2. On Nuxt 5 (Nitro v3) with `nitropack` still installed, the alias made the build fail on `h3/rules`, or, with `nitroLegacy.h3`, made Nuxt remove it and warn with `NUXT_B9015`.

- [#419](https://github.com/nuxt-modules/mcp-toolkit/pull/419) [`1a04a4a`](https://github.com/nuxt-modules/mcp-toolkit/commit/1a04a4a3af281c3adc8d82b2d6d99d01dacfe8bd) Thanks [@onmax](https://github.com/onmax)! - The module no longer aliases `h3` to nitropack's copy when Nuxt 4.7 opts into Nitro v3. Nuxt 4.7's `@nuxt/nitro-server` still depends on `nitropack`, so the alias reached Nitro v3 builds, where Nuxt removed it and warned with `NUXT_B9015`, or kept it when `nitroLegacy` was off.

- [#408](https://github.com/nuxt-modules/mcp-toolkit/pull/408) [`c4f0414`](https://github.com/nuxt-modules/mcp-toolkit/commit/c4f04142349fd9a82ea9b110cf5c0b8f4974fd38) Thanks [@onmax](https://github.com/onmax)! - The module registers its server templates in a fixed order, so the key order of `nuxt.options.nitro.virtual` stays the same between identical builds.

## 0.24.3

### Patch Changes

- [#387](https://github.com/nuxt-modules/mcp-toolkit/pull/387) [`cfdd08e`](https://github.com/nuxt-modules/mcp-toolkit/commit/cfdd08eada42dc3c8a971ba65c5123d261873cf6) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The install badge (`/mcp/badge.svg`) now only accepts hex values for `color`, `textColor` and `borderColor`, without the `#`, and uses the default color for anything else. `label` escaping also covers quotes, and the response sends a restrictive `Content-Security-Policy`. Badges rendered as images look the same.

- [#396](https://github.com/nuxt-modules/mcp-toolkit/pull/396) [`a561e1f`](https://github.com/nuxt-modules/mcp-toolkit/commit/a561e1fdb389d66c45300f9cee9ee813e12e6d60) Thanks [@onmax](https://github.com/onmax)! - IDE detection at dev server start reads the process table with one `ps` call instead of two per parent process, so `nuxt dev` no longer blocks for about 0.4 s when no IDE environment variable is set.

## 0.24.2

### Patch Changes

- [#378](https://github.com/nuxt-modules/mcp-toolkit/pull/378) [`8b6bba8`](https://github.com/nuxt-modules/mcp-toolkit/commit/8b6bba8cbd639d7ce223056543ef51fcc2632edf) Thanks [@larbish](https://github.com/larbish)! - OAuth discovery probes that append the well-known suffix to the MCP endpoint, such as `/mcp/.well-known/oauth-protected-resource` or `/mcp/admin/.well-known/oauth-authorization-server`, now get the same JSON 404 as the root `/.well-known/*` probes. Before, they fell through to the Nuxt page renderer: clients got an HTML page back, and with evlog enabled the page 404 was logged as an error under the MCP service. It is now an `info` event with status 404.

- [#385](https://github.com/nuxt-modules/mcp-toolkit/pull/385) [`ec0d225`](https://github.com/nuxt-modules/mcp-toolkit/commit/ec0d225e38918b052005935f4b2b1f872e4e96b8) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The `MCP-Session-Id` header no longer reaches session storage unless the server assigned that session.

  - `useMcpSession()` now uses the session the Node transport matched for the request, instead of reading the header. Before, with `mcp.sessions` off, a client could send any UUID and a tool calling `useMcpSession()` would read and write the store for that id. It now throws `No active MCP session`, as the docs already described. It also throws when called from `middleware`, which runs before the session is checked.
  - On Cloudflare Workers the provider no longer reads or writes `mcp:sessions-meta:*`. The Workers transport is stateless and never assigns a session id, so the id it received was always client-chosen and was used unchecked in a storage key. `invalidateMcpSession()` has nothing to invalidate there; return 401/403 from middleware to reject a request.

## 0.24.1

### Patch Changes

- [#376](https://github.com/nuxt-modules/mcp-toolkit/pull/376) [`b25a922`](https://github.com/nuxt-modules/mcp-toolkit/commit/b25a9222b6ce2d9bae858cdc697e980ef267cdff) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Load the runtime hook types (`mcp:config:resolved`, `mcp:server:created`, `mcp:tool:called`) in server code of apps that install the module. They were added to the server tsconfig `include`, which excludes `node_modules`, so `nitroApp.hooks.hook('mcp:…')` still did not typecheck. They are now referenced from the generated Nitro types instead.

## 0.24.0

### Minor Changes

- [#373](https://github.com/nuxt-modules/mcp-toolkit/pull/373) [`533ca55`](https://github.com/nuxt-modules/mcp-toolkit/commit/533ca554fd47dd70c60a84ac750659c2ab212c5e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add the `mcp:tool:called` Nitro runtime hook. It fires once per tool call with the tool `name`, its normalized `result`, `durationMs` and the request `event`, after the tool settles. Cache hits are included, and a thrown error arrives as an `isError` result, so the hook can feed usage metrics or audit logs.

  ```ts
  export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook("mcp:tool:called", ({ name, result, durationMs }) => {
      metric("mcp.tool.duration_ms", durationMs, {
        toolName: name,
        outcome: result.isError ? "error" : "success",
      });
    });
  });
  ```

  The runtime hook types (`mcp:config:resolved`, `mcp:server:created`, `mcp:tool:called`) now load in the server tsconfig. They were added to `include` without their extension, so `nitroApp.hooks.hook('mcp:…')` did not typecheck in server code.

## 0.23.0

### Minor Changes

- [#362](https://github.com/nuxt-modules/mcp-toolkit/pull/362) [`24b872c`](https://github.com/nuxt-modules/mcp-toolkit/commit/24b872c648674ae7d8cc7b26c9eb9ffae76f759a) Thanks [@johannschopplich](https://github.com/johannschopplich)! - Expose the tool result `_meta` as `meta` in `useMcpApp()` and `useToolCall()`, so views can receive data that hosts keep out of the model's context. The `ToolResultMeta` type is exported.

### Patch Changes

- [#372](https://github.com/nuxt-modules/mcp-toolkit/pull/372) [`fab36c5`](https://github.com/nuxt-modules/mcp-toolkit/commit/fab36c57887a9922efba5066a6363a8f4c863000) Thanks [@HugoRCD](https://github.com/HugoRCD)! - MCP App bundles now handle modules imported from the project like the app SFC itself. A component with `<script setup lang="ts">` no longer fails `nuxt prepare` and `nuxt build` on a clean checkout with `TSCONFIG_ERROR`. Imported SFCs get the same auto-imports (`ref`, `computed`, `useMcpApp`, …). Nuxt's path aliases into the project, such as `~~` and `#shared`, resolve. Side-effect imports like `import './app.css'` and relative `mcp.apps.css` paths resolve as well, from the SFC's directory and the project root respectively.

- [#365](https://github.com/nuxt-modules/mcp-toolkit/pull/365) [`beea029`](https://github.com/nuxt-modules/mcp-toolkit/commit/beea02944a5a592769fb198cdb0120e577ed968d) Thanks [@johannschopplich](https://github.com/johannschopplich)! - Title the `ui://` resource of an SFC app like its tool, from the SFC filename, instead of the raw app name.

- [#367](https://github.com/nuxt-modules/mcp-toolkit/pull/367) [`a1010f9`](https://github.com/nuxt-modules/mcp-toolkit/commit/a1010f9a14dc2b408563dbb9026c3b53a1b51d1c) Thanks [@johannschopplich](https://github.com/johannschopplich)! - Set `error` in `useToolCall` when the tool result reports `isError`. `useMcpApp().callTool` now sets `loading` to `false` even before the host pushes a tool result, and writes a failed call into `error`.

- [#363](https://github.com/nuxt-modules/mcp-toolkit/pull/363) [`3301aa8`](https://github.com/nuxt-modules/mcp-toolkit/commit/3301aa8d9076a558580e46828ccd45c5abc903dd) Thanks [@johannschopplich](https://github.com/johannschopplich)! - On Cloudflare Workers, MCP requests no longer fail with "unsupported server" when `agents` resolves its own copy of `@modelcontextprotocol/sdk`, and the SDK v1 deprecation warning of `agents` is gone. The module now serves requests through `createLegacyMcpHandler` from `agents/mcp`.

- [#369](https://github.com/nuxt-modules/mcp-toolkit/pull/369) [`c03285f`](https://github.com/nuxt-modules/mcp-toolkit/commit/c03285ff9ea3b815c78c3d9cace90e0f1d734a8d) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Accept `agents` from 0.20.1 and `vue` / `@vue/compiler-sfc` from 3.5.41 again. 0.22.0 raised these peer ranges without a code change that needed them, so apps on the older versions got unmet-peer warnings.

- [#370](https://github.com/nuxt-modules/mcp-toolkit/pull/370) [`825c956`](https://github.com/nuxt-modules/mcp-toolkit/commit/825c95639f4becde880824a362ace7c0f7da5796) Thanks [@renovate](https://github.com/apps/renovate)! - Update the MCP TypeScript SDK dependency to 1.32.0.

## 0.22.0

### Minor Changes

- [#353](https://github.com/nuxt-modules/mcp-toolkit/pull/353) [`5654bfa`](https://github.com/nuxt-modules/mcp-toolkit/commit/5654bfa161f14cff40217071930de3f279ab4952) Thanks [@johannschopplich](https://github.com/johannschopplich)! - `useMcpApp()` covers display mode, model context and file downloads:

  - `hostCapabilities` holds the capabilities the host announced in `ui/initialize`, so an app can check for a feature before offering it.
  - `hostContext` follows `ui/notifications/host-context-changed` and merges partial updates. Before, `theme` and `displayMode` kept their handshake values.
  - `requestDisplayMode(mode)` asks the host for `inline`, `fullscreen` or `pip` and resolves with the mode it set (through `window.openai.requestDisplayMode` in ChatGPT).
  - `updateModelContext({ content, structuredContent })` replaces the context the app contributes to the model's next turn.
  - `downloadFile(contents)` saves embedded or linked MCP resources through the host and rejects with `cancelled: true` when the user cancels. Linked files must use `http` or `https`.

  `useToolCall` is now exported from `@nuxtjs/mcp-toolkit/app` to call a tool without replacing `data`. Tool calls wait for the `ui/initialize` handshake, so calling a tool on mount no longer races it. A JSON-RPC error from the host keeps its `code` and `data` — on the rejection of the new methods, and on `error` of `useToolCall` and `useMcpApp` after a failed tool call. The new types `DisplayMode`, `HostCapabilities`, `DownloadFileContent` and `McpAppRequestError` are exported.

- [#355](https://github.com/nuxt-modules/mcp-toolkit/pull/355) [`8c279b6`](https://github.com/nuxt-modules/mcp-toolkit/commit/8c279b6e2e46faaa691a65f763df9e2bf3897fc2) Thanks [@johannschopplich](https://github.com/johannschopplich)! - Stop embedding the view HTML in MCP App tool results. Hosts load the view from the `ui://` resource, so the embedded copy only reached the model's context. `data` is now `null` until the host pushes the tool result, and `initialData` holds the first payload the view receives. An error result or a cancelled call sets `error` and clears `loading` instead of leaving the view loading.

### Patch Changes

- [#351](https://github.com/nuxt-modules/mcp-toolkit/pull/351) [`630af41`](https://github.com/nuxt-modules/mcp-toolkit/commit/630af41c3e9b16b856213c691e326b36bf694d3e) Thanks [@johannschopplich](https://github.com/johannschopplich)! - An MCP App without a `title` is titled from its SFC filename: `create-final-icon.vue` shows as "Create Final Icon" instead of "Create Final Icon.Tool", the name of the generated tool module.

## 0.21.0

### Minor Changes

- [#327](https://github.com/nuxt-modules/mcp-toolkit/pull/327) [`46645c4`](https://github.com/nuxt-modules/mcp-toolkit/commit/46645c44f84c3630d4f1dfbed6e9cae62d1c2a4b) Thanks [@larbish](https://github.com/larbish)! - Advertise the MCP server in `/llms.txt` when [`nuxt-llms`](https://github.com/nuxt-content/nuxt-llms) is registered.

  Agents that discover a site through `llms.txt` can now find its MCP endpoint without a hand-configured URL. Register both modules and an `## MCP Server` section is appended to the file:

  ```md [llms.txt]
  ## MCP Server

  Query Example data from your agent.

  - [Example MCP](https://example.com/mcp): Streamable HTTP endpoint — connect an MCP client to this URL to call the tools, resources and prompts exposed by this site.
  - [MCP documentation](https://example.com/docs/mcp): How to connect to this MCP server.
  ```

  The section is built from `llms.domain` + `mcp.route` (endpoint URL), `mcp.name` (label), `mcp.description` (section description), and `mcp.browserRedirect` (documentation link, when set to something other than `/`).

  Set `mcp.llms: false` to leave `/llms.txt` untouched. A section you title `MCP Server` yourself always wins, and nothing is registered when `nuxt-llms` isn't installed.

  Note this is a discoverability convention, not part of the MCP specification — spec'd discovery through an AI Catalog and Server Cards is still a draft.

## 0.20.0

### Minor Changes

- [#342](https://github.com/nuxt-modules/mcp-toolkit/pull/342) [`4907927`](https://github.com/nuxt-modules/mcp-toolkit/commit/490792745bafcc9870663f02d549650f140da496) Thanks [@miguelrk](https://github.com/miguelrk)! - Customize isolated MCP App bundles with global stylesheets, additional Vite plugins, declarative Vue plugin installation, and custom entries. Vue-only libraries such as Nuxt UI can now run inside app iframes without sharing the host Nuxt runtime.

### Patch Changes

- [#343](https://github.com/nuxt-modules/mcp-toolkit/pull/343) [`1009e4b`](https://github.com/nuxt-modules/mcp-toolkit/commit/1009e4bfafabe52e0ca5fe844bbad84871819980) Thanks [@miguelrk](https://github.com/miguelrk)! - The DevTools MCP Inspector launcher now forwards configured HTTP headers such as `Authorization` when it starts the official inspector process. This keeps authenticated endpoints working from Nuxt DevTools without needing to re-enter the headers in the Inspector UI.

## 0.19.0

### Minor Changes

- [#319](https://github.com/nuxt-modules/mcp-toolkit/pull/319) [`d33e0ca`](https://github.com/nuxt-modules/mcp-toolkit/commit/d33e0ca7e55a3aec357a9e16820d3d8122ed3394) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Clients can send an `X-MCP-Tools` header with a comma-separated list of tool names to limit what `tools/list` exposes. Names must match the catalog (including filename-generated kebab-case); unknown names return HTTP 400. No `server/mcp/index.ts` is required.

### Patch Changes

- [`620cc8a`](https://github.com/nuxt-modules/mcp-toolkit/commit/620cc8a868920053b1f35f0deff8f0d692e9dc68) Thanks [@HugoRCD](https://github.com/HugoRCD)! - MCP Apps with `<script setup lang="ts">` bundle again on Vite 8. The isolated app build no longer inherits the host `tsconfig.json` (which extends `.nuxt/tsconfig.json` before Nuxt has written it).

- [#322](https://github.com/nuxt-modules/mcp-toolkit/pull/322) [`7503516`](https://github.com/nuxt-modules/mcp-toolkit/commit/7503516e5e421b6179e36240f119ff6d15fe5757) Thanks [@HugoRCD](https://github.com/HugoRCD)! - The DevTools MCP Inspector launch always fetches `@modelcontextprotocol/inspector` from registry.npmjs.org, so a private npmrc can no longer 401 the download. Override with `MCP_INSPECTOR_REGISTRY` if you need a mirror.

  The inspector now opens in a new browser tab instead of an iframe inside DevTools — the official UI is a full-page app and does not fit that panel. The MCP URL uses `localhost` so the inspector can reach Nuxt on either IPv4 or IPv6 loopback.

## 0.18.1

### Patch Changes

- [#306](https://github.com/nuxt-modules/mcp-toolkit/pull/306) [`9586655`](https://github.com/nuxt-modules/mcp-toolkit/commit/958665527e5970327a4131152cb2ed52df4a3921) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Send `log.notify.*` on the stream of the request being handled, so a notification emitted from a tool, resource or prompt is no longer lost. It previously went to the client's standalone SSE stream, which the client opens only after `connect()` returns — anything sent before then, including from the first tool call, was dropped. The client's `logging/setLevel` is still honoured.

## 0.18.0

### Minor Changes

- [#284](https://github.com/nuxt-modules/mcp-toolkit/pull/284) [`70f1282`](https://github.com/nuxt-modules/mcp-toolkit/commit/70f128218ba5130df42ead5739c6a14857d19c26) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Migrate Code Mode to secure-exec 0.3 (`>=0.3.3` peer dependency) and replace the removed network adapter with an `mcp-rpc` host binding so sandbox tool calls still reach the dispatcher.

### Patch Changes

- [#284](https://github.com/nuxt-modules/mcp-toolkit/pull/284) [`70f1282`](https://github.com/nuxt-modules/mcp-toolkit/commit/70f128218ba5130df42ead5739c6a14857d19c26) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix MCP App handler bundling when `defineMcpApp` handlers use TypeScript syntax (e.g. `$fetch<T>()`) by transpiling extracted macro args before emitting Nitro virtual modules. Closes [#279](https://github.com/nuxt-modules/mcp-toolkit/issues/279).

- [#286](https://github.com/nuxt-modules/mcp-toolkit/pull/286) [`1ffea4c`](https://github.com/nuxt-modules/mcp-toolkit/commit/1ffea4c102095210ad6137d7cb564cdd26da99f6) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Expose `initialData` from `useMcpApp()` as an immutable snapshot of the handler's initial `structuredContent`, separate from `data` which continues to refresh on `callTool` and host `tool-result` pushes. Closes [#280](https://github.com/nuxt-modules/mcp-toolkit/issues/280).

## 0.17.2

### Patch Changes

- [#263](https://github.com/nuxt-modules/mcp-toolkit/pull/263) [`08369d4`](https://github.com/nuxt-modules/mcp-toolkit/commit/08369d4f6f0a2e86f7da0b904f0dc4371de95849) Thanks [@HugoRCD](https://github.com/HugoRCD)! - fix(transport): use JSON response mode for stateless Node transport

## 0.17.1

### Patch Changes

- [#261](https://github.com/nuxt-modules/mcp-toolkit/pull/261) [`500c43e`](https://github.com/nuxt-modules/mcp-toolkit/commit/500c43e6ef0befdff47e2c574f8615594c68e47e) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix "spawn npx ENOENT" error when launching the MCP Inspector on Windows.

  Since the Node.js CVE-2024-27980 mitigation (Node 18.20.2 / 20.12.2), `child_process.spawn` no longer resolves `.cmd`/`.bat` shims on Windows without `shell: true`. This caused the DevTools "Launch Inspector" button to throw `ENOENT` on every Windows machine.

  `shell: true` is now passed only when `process.platform === 'win32'`, leaving the default behaviour unchanged on Linux and macOS.

  Closes [#259](https://github.com/nuxt-modules/mcp-toolkit/issues/259).

## 0.17.0

### Minor Changes

- [#248](https://github.com/nuxt-modules/mcp-toolkit/pull/248) [`067ab3e`](https://github.com/nuxt-modules/mcp-toolkit/commit/067ab3e3e0164b0b69da16f5394dd1f870bf68ff) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Route MCP Apps to any named handler — no manual filtering required. Until now every `defineMcpApp` SFC was hard-attributed to the implicit `apps` handler, so multiple `app/mcp/*.vue` files could only be exposed together on `/mcp/apps`. Two new mechanisms (consistent with the rest of the module) let you split apps across handlers.

  ### Sub-folder convention

  The first sub-directory under `app/mcp/` becomes the named-handler attribution — same idea as `server/mcp/handlers/<name>/` for tools, resources, and prompts:

  ```bash
  app/mcp/
  ├── color-picker.vue          # → /mcp/apps   (default)
  ├── finder/
  │   └── stay-finder.vue       # → /mcp/finder
  └── checkout/
      └── stay-checkout.vue     # → /mcp/checkout
  ```

  Pair each sub-folder with its handler index file (one-liner is fine):

  ```ts [server/mcp/handlers/finder/index.ts]
  import { defineMcpHandler } from "@nuxtjs/mcp-toolkit/server";

  export default defineMcpHandler({});
  ```

  With `defaultHandlerStrategy: 'orphans'` (the default), each app surfaces on exactly one route.

  ### Explicit `attachTo` / `group` / `tags` overrides

  Three new fields on `defineMcpApp` let an SFC opt out of the folder convention or add filterable metadata. They override any sub-folder default:

  ```vue [app/mcp/stay-finder.vue]
  <script setup lang="ts">
  defineMcpApp({
    attachTo: "finder", // override → /mcp/finder
    group: "stays", // top-level filter for getMcpTools({ group })
    tags: ["searchable", "demo"], // top-level filter for getMcpTools({ tags })
    // ...
  });
  </script>
  ```

  The generated tool and resource carry `_meta.handler = 'finder'`, top-level `group` and `tags`, so `getMcpTools({ handler: 'finder' })` / `getMcpTools({ tags: ['searchable'] })` filters work the same way they do for ordinary tools.

  ### Build-time validation

  `attachTo`, `group`, and `tags` must be **string literals** (e.g. `'finder'`, `['a', 'b']`). The toolkit reads them statically from the `defineMcpApp` macro at build time so routing decisions are deterministic across dev, build, and deploy. A dynamic expression (`attachTo: someVar`) fails the build with a clear message.

  ### Back-compat

  100% additive — apps without sub-folders or explicit overrides keep their previous behaviour (attached to `apps`, surfaced on `/mcp/apps`). The previous "manual filter inside `defineMcpHandler`" workaround documented in [MCP Apps internals](https://mcp-toolkit.nuxt.dev/advanced/mcp-apps-internals#multiple-handlers) is no longer required.

  See [Apps · Authoring → Routing apps to a specific handler](https://mcp-toolkit.nuxt.dev/apps/authoring#routing-apps-to-a-specific-handler).

- [#250](https://github.com/nuxt-modules/mcp-toolkit/pull/250) [`1ad6f3d`](https://github.com/nuxt-modules/mcp-toolkit/commit/1ad6f3d8eebd3e74e688e688a49f12734130158b) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Expose two Nitro runtime hooks for the MCP request lifecycle. Subscribe from a `server/plugins/*.ts` plugin to inject custom logic without owning a `defineMcpHandler` — listeners that throw are logged via consola and the request continues.

  ```
  defineMcpHandler middleware → mcp:config:resolved → createMcpServer → mcp:server:created → transport
  ```

  ### `mcp:config:resolved`

  Fires per request after dynamic `tools` / `resources` / `prompts` resolvers and `enabled(event)` guards have run, **before** the per-request `McpServer` is built. Mutate `ctx.config` in place to add, remove or transform definitions for this request only.

  ```ts [server/plugins/mcp-filter.ts]
  export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook("mcp:config:resolved", ({ config, event }) => {
      if (!event.context.user) {
        config.tools = config.tools.filter((t) => !t.tags?.includes("admin"));
      }
    });
  });
  ```

  ### `mcp:server:created`

  Fires per request after every tool / resource / prompt has been registered, **before** the server is connected to the transport. Receives the SDK `McpServer` instance — call `server.registerTool(...)` to add definitions late, or use `getSdkServer(server)` to reach the low-level `Server` and `setRequestHandler(...)` for custom JSON-RPC methods.

  ```ts [server/plugins/mcp-whoami.ts]
  export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook("mcp:server:created", ({ server, event }) => {
      server.registerTool("whoami", { description: "Return the current user id" }, async () => ({
        content: [{ type: "text", text: String(event.context.userId ?? "anonymous") }],
      }));
    });
  });
  ```

  ### Public API additions
  - `McpResolvedConfig` — type of the resolved per-request server config.
  - `getSdkServer(server)` — reach the underlying SDK `Server` instance from an `McpServer`.

  Both are exported from `@nuxtjs/mcp-toolkit/server`. See [Hooks · Runtime hooks](https://mcp-toolkit.nuxt.dev/advanced/hooks#runtime-hooks).

## 0.16.1

### Patch Changes

- [#246](https://github.com/nuxt-modules/mcp-toolkit/pull/246) [`a918138`](https://github.com/nuxt-modules/mcp-toolkit/commit/a9181385dece334957d81fe353a1db03df8d8fed) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Default `swr` to `false` for cached tools and resources. Nitro's underlying default (`swr: true`) returned stale entries immediately and refreshed the handler in a background task that ran after the MCP request had been answered, silently dropping any request-scoped writes (e.g. `useLogger(event).set()`). Pass `cache: { maxAge: '1h', swr: true }` to opt back in.

## 0.16.0

### Minor Changes

- [#241](https://github.com/nuxt-modules/mcp-toolkit/pull/241) [`1833fa6`](https://github.com/nuxt-modules/mcp-toolkit/commit/1833fa6094a59285bd3829cca64395618b8e72c7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Defer evlog setup to `evlog/nuxt`, and auto-tag MCP wide events with sensible defaults.

  The toolkit no longer registers an evlog Nitro module — install `evlog`, add `'evlog/nuxt'` to `modules`, and configure observability from the top-level `evlog: { … }` key in `nuxt.config.ts`. In return, the integration gets dramatically more value out-of-the-box:

  - **Auto `service` for MCP traffic.** When `evlog/nuxt` is registered, the toolkit injects `evlog.routes['/mcp/**'] = { service: '<evlog.env.service>/mcp' }` (or slugified `mcp.name`) unless you've pinned the route yourself.
  - **Auto `user.*` / `session.*` tagging.** After your MCP middleware runs, the toolkit reads `event.context.user` (`id`, `email`, `name`), `event.context.userId`, and `event.context.session.id` and tags the wide event with the canonical schema every drain understands. Works with better-auth, custom API key handlers, anything that follows the Nuxt context convention.
  - **`setUser` / `setSession` helpers** on `useMcpLogger()` for tools that want to enrich beyond what middleware sets.

  ### Migration

  ```ts
  // Before
  export default defineNuxtConfig({
    modules: ["@nuxtjs/mcp-toolkit"],
    mcp: {
      logging: {
        env: { service: "my-app" },
        sampling: { rates: { info: 30 } },
      },
    },
  });

  // After
  export default defineNuxtConfig({
    modules: ["evlog/nuxt", "@nuxtjs/mcp-toolkit"],
    evlog: {
      env: { service: "my-app" },
      sampling: { rates: { info: 30 } },
      // No need to pin `routes['/mcp/**']` — auto-tagged with `my-app/mcp`.
    },
  });
  ```

  ### `mcp.logging` modes

  | Value                 | Behavior                                                      |
  | --------------------- | ------------------------------------------------------------- |
  | `undefined` (default) | On if `evlog/nuxt` is registered, off otherwise.              |
  | `true`                | Asserts `evlog/nuxt` is registered. Build throws if it isn't. |
  | `false`               | Opt out. `log.notify(...)` keeps working.                     |

  The object form of `mcp.logging` is removed — pass options under the top-level `evlog: { … }` key instead.

- [#238](https://github.com/nuxt-modules/mcp-toolkit/pull/238) [`2258de8`](https://github.com/nuxt-modules/mcp-toolkit/commit/2258de8be03433d396d31eb444fe52a35352714f) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `listMcpTools`, `listMcpResources`, `listMcpPrompts`, and `listMcpDefinitions` helpers to read the toolkit's discovered tools, resources, and prompts from your own server routes — without duplicating their names and descriptions.

  ### Usage

  ```ts
  // server/routes/.well-known/mcp/server-card.json.get.ts
  import { listMcpDefinitions } from "@nuxtjs/mcp-toolkit/server";

  export default defineEventHandler(async (event) => {
    const { tools, resources, prompts } = await listMcpDefinitions({ event });
    return {
      name: "My MCP Server",
      tools: tools.map((t) => ({ name: t.name, description: t.description })),
      resources: resources.map((r) => ({
        name: r.name,
        uri: r.uri,
        description: r.description,
      })),
      prompts: prompts.map((p) => ({
        name: p.name,
        description: p.description,
      })),
    };
  });
  ```

  Each helper returns JSON-friendly summaries (`name`, `title`, `description`, `group`, `tags` — plus `uri` for resources). Names auto-generated from filenames are already resolved, so what you get matches exactly what an MCP client sees in `tools/list`.

  ### Filtering

  Every helper accepts a `ListMcpDefinitionsOptions` object — filters compose with AND semantics:

  - `event` — apply per-definition `enabled()` guards using the request context.
  - `group` (`string | string[]`) — only include definitions in one of these groups (OR-match).
  - `tags` (`string | string[]`) — only include definitions with at least one of these tags (OR-match).

  ```ts
  const adminDestructive = await listMcpTools({
    event,
    group: "admin",
    tags: "destructive",
  });
  ```

  The new helpers are also auto-imported on the server (when `autoImports` is enabled), so you can use them without importing.

- [#240](https://github.com/nuxt-modules/mcp-toolkit/pull/240) [`4b00084`](https://github.com/nuxt-modules/mcp-toolkit/commit/4b00084ec8da8f839db6260750f487b4a3d86eba) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add multi-handler organization: every auto-discovered tool, resource, or prompt can now be attributed to a named handler without manual filtering. One folder convention, one function-based escape hatch.

  ### Folder convention (the way to attribute)

  Drop a definition under `server/mcp/handlers/<name>/{tools,resources,prompts}/` and it's auto-attached to the named handler `<name>` (mounted at `/mcp/<name>`). The handler `index.ts` is required, even as a one-liner — it's what registers the route:

  ```
  server/mcp/handlers/admin/
  ├── index.ts              # export default defineMcpHandler({ middleware: requireAdmin })
  ├── tools/delete-user.ts  # → /mcp/admin (auto)
  └── prompts/help.ts       # → /mcp/admin (auto)
  ```

  ### `getMcp*` raw helpers (the escape hatch)

  For cross-cutting cases — "every tool tagged X", "every orphan", "everything except this group" — pass a function that calls one of the new raw helpers. They return full definition objects (with handlers and Zod schemas), exactly what `defineMcpHandler` expects:

  ```ts
  import { defineMcpHandler, getMcpTools } from "@nuxtjs/mcp-toolkit/server";

  export default defineMcpHandler({
    tools: (event) => getMcpTools({ event, tags: ["searchable"] }),
  });
  ```

  `getMcpTools`, `getMcpResources`, and `getMcpPrompts` accept the same options as `listMcp*`.

  ### Default handler strategy

  New `mcp.defaultHandlerStrategy` config (default `'orphans'`) controls which definitions land on `/mcp` when named handlers exist. With `'orphans'`, each definition shows up in exactly one place. Set to `'all'` to keep the pre-multi-handler behaviour.

  ### `listMcp*` filters + summary `handler`

  The listing helpers gain two new options:

  - `handler` (`string | string[]`) — keep only definitions attributed to one of these named handlers.
  - `orphansOnly` (`boolean`) — keep only orphan definitions.

  Each summary now exposes a `handler?: string` field with the attributed handler name (or undefined for orphans).

  ### Back-compat

  100% additive when you don't use the new convention — apps without `server/mcp/handlers/` see no behaviour change. Top-level handler files (`server/mcp/<name>.ts`) keep their pre-feature behaviour: when `tools` is omitted, the full pool is exposed (so code-mode-style wrappers continue to work without any change). Existing `tools: [...]` and `tools: ev => ...` patterns also keep working.

  ```ts
  // Before — manual filtering
  export default defineMcpHandler({
    name: "apps",
    tools: allTools.filter((t) => t._meta?.group === "apps"),
  });

  // After — folder convention (move to server/mcp/handlers/apps/, drop the filter)
  export default defineMcpHandler({
    description: "Apps handler",
  });
  ```

  See [`/handlers/organization`](https://mcp-toolkit.nuxt.dev/handlers/organization) for the full guide.

## 0.15.0

### Minor Changes

- [#229](https://github.com/nuxt-modules/mcp-toolkit/pull/229) [`7c07d28`](https://github.com/nuxt-modules/mcp-toolkit/commit/7c07d2884eb202bd8f19c570895776d9c3912891) Thanks [@HugoRCD](https://github.com/HugoRCD)! - **MCP Apps** — author interactive UI widgets as Vue Single-File Components and ship them to MCP Apps-compatible hosts such as Cursor and ChatGPT.

  ### Authoring

  Drop a `.vue` file in `app/mcp/`, declare the tool with `defineMcpApp`, and the toolkit takes care of the rest:

  ```vue
  <script setup lang="ts">
  import { z } from "zod";

  defineMcpApp({
    description: "Pick a colour and preview a palette.",
    inputSchema: { base: z.string().describe("Hex colour, e.g. #2563eb") },
    handler: async ({ base }) => ({
      structuredContent: await $fetch("/api/palette", { query: { base } }),
    }),
  });

  const { data, sendPrompt } = useMcpApp();
  </script>

  <template>
    <button v-for="s in data?.swatches" :key="s.hex" @click="sendPrompt(`Use ${s.name}`)">
      {{ s.name }}
    </button>
  </template>
  ```

  Each SFC becomes:

  - a `defineMcpTool`-style tool registered on the handler,
  - a `text/html;profile=mcp-app` UI resource at `ui://mcp-app/<name>`,
  - a single-file HTML bundle (Vue runtime + your code + scoped CSS) served inline.

  The handler runs server-side and returns `structuredContent`, which is inlined into the bundled HTML so the iframe boots **with full data on the first paint** — no extra round-trip, no flicker.

  ### Single client-side composable

  `useMcpApp<T>()` is auto-imported into every `app/mcp/*.vue` SFC and exposes the full surface:

  - `data`, `loading`, `error`, `pending` — reactive state.
  - `hostContext` — theme, display mode, container size, locale, time zone, platform.
  - `callTool(name, params)` — re-invoke any MCP tool and refresh `data` in place.
  - `sendPrompt(prompt)` — push a follow-up into the chat to trigger another tool/app.
  - `openLink(url)` — ask the host to open a URL outside the iframe sandbox.

  The host bridge transparently negotiates between modern JSON-RPC, the legacy `mcp-ui` envelope, and the ChatGPT Apps SDK globals.

  ### Security defaults

  Every app HTML ships with a strict Content Security Policy. Allow external assets per app via:

  ```ts
  defineMcpApp({
    csp: {
      resourceDomains: ["https://images.example.com"], // <img>, <style>, fonts
      connectDomains: ["https://api.example.com"], // fetch / XHR / WebSocket
    },
  });
  ```

  CSP origins are validated at build time (only `http(s)://` / `ws(s)://`, no path/query/quote characters), and the same allow-list is mirrored into `_meta.ui.csp` and `_meta['openai/widgetCSP']` for hosts that enforce CSP themselves.

  ### Tree-shakable

  The MCP Apps pipeline is fully optional: when no `app/mcp/` directory exists, none of the runtime, the macro, or the auto-imports are emitted.

  ### Docs
  - [Apps guide](https://mcp-toolkit.nuxt.dev/apps/overview) — full authoring walkthrough, host context, follow-ups, host compatibility matrix.
  - [MCP Apps internals](https://mcp-toolkit.nuxt.dev/advanced/mcp-apps-internals) — build pipeline, host bridge protocol, security model, advanced patterns.

## 0.14.0

### Minor Changes

- [#226](https://github.com/nuxt-modules/mcp-toolkit/pull/226) [`2dd1e29`](https://github.com/nuxt-modules/mcp-toolkit/commit/2dd1e29ae5915d962508957d7a21740704ad6d04) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `useMcpElicitation()` for requesting structured input from the connected client (MCP spec 2025-11-25).

  ```typescript
  const elicit = useMcpElicitation();

  const result = await elicit.form({
    message: "Pick a release channel",
    schema: { channel: z.enum(["stable", "beta"]) },
  });
  if (result.action !== "accept") return "Cancelled.";
  ```

  - **Form mode** — pass a Zod raw shape; the response is validated and fully typed.
  - **URL mode** — `elicit.url({ message, url })` redirects the user to a hosted page (opt-in per the spec).
  - **Confirm** — `elicit.confirm(message)` returns a `boolean`.
  - **Capability check** — `elicit.supports('form' | 'url')` follows the spec's backwards compatibility rule (an empty `elicitation: {}` capability defaults to form support; once `url` is declared explicitly, `form` must be too).
  - **Typed errors** — `McpElicitationError` with `code: 'unsupported' | 'invalid-schema' | 'invalid-response'` so callers can fall back gracefully when the client doesn't support the prompt.
  - Underlying validation: Zod → JSON Schema (per the MCP spec, the schema must be a flat object of primitives, enums, or string-enum arrays — nested objects are rejected up front).

  The composable is auto-imported alongside the existing helpers and re-exported from `@nuxtjs/mcp-toolkit/server`. The toolkit also re-exports `useMcpServer()` and `useMcpSession()` from the same entry point.

  Also bumps the DevTools MCP Inspector launch budget to 60s with a fast-path that resolves as soon as the inspector emits its ready URL with the captured `MCP_PROXY_AUTH_TOKEN`, so the Inspector tab no longer times out on a cold `npx` install when testing elicitation.

- [#227](https://github.com/nuxt-modules/mcp-toolkit/pull/227) [`6ca0c23`](https://github.com/nuxt-modules/mcp-toolkit/commit/6ca0c23f7b077b6c5af7f862f63ffa5bdee5f87b) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `useMcpLogger()` and first-class observability via [evlog](https://evlog.dev), shipped as an **optional peer dependency**.

  The composable is split into two clearly-named channels so it's always obvious what reaches the user vs. your server logs:

  ```typescript
  const log = useMcpLogger("billing");

  // → MCP client (Inspector / Cursor / Claude — notifications/message). Always works.
  await log.notify.info({ msg: "starting charge", amount });

  // → server-side wide event (dev terminal + drains). Requires `evlog` installed.
  log.set({ user: { id: userId } });
  log.event("charge_started", { amount });
  ```

  - **Client channel** — `log.notify(level, data, logger?)` plus `notify.debug` / `notify.info` / `notify.warning` / `notify.error` shortcuts. Always resolves, never throws, and respects the client's `logging/setLevel` per session. The toolkit declares the `logging` server capability automatically. Works without `evlog`.
  - **Server channel** — `log.set(fields)` accumulates context onto the request's evlog wide event; `log.event(name, fields?)` captures a discrete event; `log.evlog` exposes the full [`RequestLogger`](https://evlog.dev/docs/api/request-logger) (`fork`, `error`, `getContext`, …). Throws `McpObservabilityNotEnabledError` when observability is off.

  ### Opt-in observability

  `evlog` is an **optional peer dependency** — install it to unlock wide events:

  ```bash
  pnpm add evlog
  ```

  `mcp.logging` modes:

  | Value             | Behavior                                                                                              |
  | ----------------- | ----------------------------------------------------------------------------------------------------- |
  | omitted (default) | Auto-detect: on if `evlog` is installed, off otherwise.                                               |
  | `true` or object  | Force on. Build throws with install instructions if `evlog` is missing.                               |
  | `false`           | Force off. `notify` keeps working; `set` / `event` / `evlog` throw `McpObservabilityNotEnabledError`. |

  ### Native MCP wide-event tagging

  When observability is active, every MCP request is wrapped in an evlog wide event natively tagged with the JSON-RPC payload — no user code required:

  | Field                                      | Description                                                |
  | ------------------------------------------ | ---------------------------------------------------------- |
  | `mcp.transport`                            | `streamable-http` / `cloudflare-do`                        |
  | `mcp.route`                                | The configured MCP endpoint path                           |
  | `mcp.session_id`                           | From the `mcp-session-id` header                           |
  | `mcp.method`                               | `tools/call`, `tools/list`, `initialize`, …                |
  | `mcp.request_id`                           | The JSON-RPC id                                            |
  | `mcp.tool` / `mcp.resource` / `mcp.prompt` | Filled per `tools/call` / `resources/read` / `prompts/get` |

  Batched JSON-RPC payloads expose plural arrays (`mcp.methods`, `mcp.tools`, …).

  ### Ship to your observability stack

  Once `evlog` is installed, every MCP wide event can be forwarded to **Axiom, Sentry, OTLP, HyperDX, Datadog, Better Stack, or PostHog** with a single Nitro plugin — no MCP-specific glue, just the standard `evlog:drain` hook:

  ```typescript
  // server/plugins/evlog-axiom.ts
  import { createAxiomDrain } from "evlog/adapters/axiom";

  export default defineNitroPlugin((nitroApp) => {
    nitroApp.hooks.hook("evlog:drain", createAxiomDrain());
  });
  ```

  Register multiple drains in parallel, or write a custom one with `(ctx) => Promise<void>`. See [evlog.dev](https://evlog.dev) for the full list.

  ### Compatibility

  When wired in, the integration plays nicely with `@nuxthub/core` and other modules that pull in CLI dependencies (e.g. `drizzle-kit`) — we no longer force `noExternals: true` globally; instead we inline only `evlog` and `evlog/nitro`.

### Patch Changes

- [#221](https://github.com/nuxt-modules/mcp-toolkit/pull/221) [`84bdb8e`](https://github.com/nuxt-modules/mcp-toolkit/commit/84bdb8e3ec54c01312233b6c808e3e79207e5ba8) Thanks [@benjamincanac](https://github.com/benjamincanac)! - Reject GET SSE requests in stateless mode to prevent serverless functions from hitting execution timeouts

- [#228](https://github.com/nuxt-modules/mcp-toolkit/pull/228) [`756985b`](https://github.com/nuxt-modules/mcp-toolkit/commit/756985ba2987d8aa288ec4ed3fd0727b14d9f249) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Internal refactor: tighten TypeScript across the module and split `module.ts` into focused setup helpers (`evlog`, `nitro-aliases`, `definitions`, `auto-imports`). Removes the remaining `as any` casts in `server.ts`, `logger.ts`, `elicitation.ts`, `utils.ts`, `compat.ts`, `executor.ts` and `handler.ts`, centralises virtual-module declarations under `runtime/types/virtual-modules.d.ts`, and adds an ambient type surface for the optional `secure-exec` peer dep. No public API changes.

## 0.13.4

### Patch Changes

- [#214](https://github.com/nuxt-modules/mcp-toolkit/pull/214) [`576b87d`](https://github.com/nuxt-modules/mcp-toolkit/commit/576b87d9fdb55647e98420e81c68dc48432542da) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `audioResult()` helper (and server auto-import) for tool handlers returning MCP audio content (base64 + MIME type), mirroring `imageResult`.

- [`6a6227c`](https://github.com/nuxt-modules/mcp-toolkit/commit/6a6227cfa17f6479277bba47afaf2ea0c8110191) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix file path generation on Windows producing backslashes instead of forward slashes.

- [`6a6227c`](https://github.com/nuxt-modules/mcp-toolkit/commit/6a6227cfa17f6479277bba47afaf2ea0c8110191) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Harden code-mode executor with resource limits (memory, timeout, call-depth), per-execution `AsyncLocalStorage` context, and concurrency safety via a semaphore that caps parallel sandbox runs.

- [`6a6227c`](https://github.com/nuxt-modules/mcp-toolkit/commit/6a6227cfa17f6479277bba47afaf2ea0c8110191) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Prefer `structuredContent` over raw `content` when dispatching code-mode tool results, preserving typed return values for the caller.

- [`6a6227c`](https://github.com/nuxt-modules/mcp-toolkit/commit/6a6227cfa17f6479277bba47afaf2ea0c8110191) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Surface tool errors as throwable exceptions inside the code-mode sandbox instead of silently returning `isError` results.

- [`6a6227c`](https://github.com/nuxt-modules/mcp-toolkit/commit/6a6227cfa17f6479277bba47afaf2ea0c8110191) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Generate typed return values in the code-mode `codemode` object from each tool's `outputSchema`, so sandbox code gets accurate autocomplete and type-safety.

## 0.13.3

### Patch Changes

- [#201](https://github.com/nuxt-modules/mcp-toolkit/pull/201) [`7b46428`](https://github.com/nuxt-modules/mcp-toolkit/commit/7b4642859df2979af5f886239df41a26cd8fc7b7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix h3 v2 poisoning Nitro bundle and suppress secure-exec warning

  - Add Nitro alias to resolve h3 from nitropack's own dependency chain, preventing h3 v2 (from peer dep) from overriding h3 v1 in the entire Nitro bundle
  - Add `secure-exec` to `rollupConfig.external` in addition to `externals.external` to suppress the Rollup warning in dev mode

## 0.13.2

### Patch Changes

- [`f761b78`](https://github.com/nuxt-modules/mcp-toolkit/commit/f761b78f0c0790b8555f5354a7053b41987df7dd) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix h3 v1/v2 compatibility in compat layer and node transport

  - Replace dynamic `import('h3')` with static imports of `getRequestURL`, `getMethod`, `getRequestHeaders`, `getRequestWebStream` — these exist in both h3 v1 and v2, unlike `toWebRequest` which h3 v2 does not export
  - Make `toWebRequest` synchronous with a manual `Request` construction fallback
  - Add duck-type check for srvx `Request` objects that may not pass `instanceof` across realms
  - Safe `event.node.res` access in node transport (h3 v2 may not have `event.node`)
  - Mark `secure-exec` as Nitro external to suppress build warnings

## 0.13.1

### Patch Changes

- [#196](https://github.com/nuxt-modules/mcp-toolkit/pull/196) [`f608ddd`](https://github.com/nuxt-modules/mcp-toolkit/commit/f608ddd11b410efc44f543d5fc3bf352eb26e0bb) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Read incoming MCP headers from `event.node.req` first so Nitro on Node (e.g. Vercel) does not call `Headers#get` on plain header objects, avoiding `get is not a function` at `/mcp`. Exports `getIncomingHeader` from `@nuxtjs/mcp-toolkit/server` for app middleware.

## 0.13.0

### Minor Changes

- [`8e0d297`](https://github.com/nuxt-modules/mcp-toolkit/commit/8e0d297c1a2486c7c302d9d76a9beb56945ec2cd) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Align MCP tool, resource, and prompt types with the MCP SDK; add `sdk-extra` exports; improve codemode typings; add `sdk-types-compat` tests ([#182](https://github.com/nuxt-modules/mcp-toolkit/pull/182)).

### Patch Changes

- [#192](https://github.com/nuxt-modules/mcp-toolkit/pull/192) [`e129387`](https://github.com/nuxt-modules/mcp-toolkit/commit/e129387838cbe9ebbae4500b138d3fc6af9ad431) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Fix Cloudflare (Nitro) builds failing when codemode’s Node-only executor pulled in `secure-exec` and `node:http`: lazy-load the executor and alias it to a Workers-safe stub when the preset is cloudflare ([#189](https://github.com/nuxt-modules/mcp-toolkit/issues/189)). `experimental_codeMode` remains unsupported on Workers and returns a clear runtime error if enabled.

- [#183](https://github.com/nuxt-modules/mcp-toolkit/pull/183) [`8e011c5`](https://github.com/nuxt-modules/mcp-toolkit/commit/8e011c5f1dc2eb872ba84b5068e3fd8db1e178e7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Improve h3 compatibility for MCP transports: `eventToWebRequest` uses `event.req` on h3 v2 and calls h3’s `toWebRequest` via namespace when available on v1 (no static `import { toWebRequest }` so h3 v2 installs don’t break); widen the `h3` peer range to `>=1.10.0`.

## 0.12.0

### Minor Changes

- [#169](https://github.com/nuxt-modules/mcp-toolkit/pull/169) [`4e686f9`](https://github.com/nuxt-modules/mcp-toolkit/commit/4e686f9cf16cf2a522bcc7043eadc9abffa54678) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Re-export `completable` from the MCP SDK and register it as a server auto-import for prompt argument autocompletion.

- [#170](https://github.com/nuxt-modules/mcp-toolkit/pull/170) [`516b157`](https://github.com/nuxt-modules/mcp-toolkit/commit/516b157d4e5542caad72b7d3809ff65680baa3ff) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `extractToolNames` utility to extract tool names from MCP JSON-RPC requests. Auto-imported in server context for use in middleware logging, monitoring, and access control.

- [#176](https://github.com/nuxt-modules/mcp-toolkit/pull/176) [`b82fcd2`](https://github.com/nuxt-modules/mcp-toolkit/commit/b82fcd20c485521af80bf714309ab86bcb998e27) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `group` and `tags` fields to `defineMcpTool()`, `defineMcpResource()`, and `defineMcpPrompt()` for organizing definitions by functional categories. Groups are auto-inferred from subdirectory structure (e.g. `server/mcp/tools/admin/delete-user.ts` → `group: 'admin'`), with explicit values taking precedence. For tools, `group` and `tags` are exposed to clients via `_meta` in `tools/list` responses. Recursive file loading is now supported for all definition types.

- [#173](https://github.com/nuxt-modules/mcp-toolkit/pull/173) [`3b6d25b`](https://github.com/nuxt-modules/mcp-toolkit/commit/3b6d25b584aca340165c3d01d821ef52c94c3aa7) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Export `McpToolExtra`, `McpPromptExtra`, and `McpResourceExtra` type aliases for typing the `extra` argument in MCP handlers without importing SDK internals. Add `autoImports` module option to disable all auto-imports and require explicit imports from `@nuxtjs/mcp-toolkit/server`.

- [#174](https://github.com/nuxt-modules/mcp-toolkit/pull/174) [`03dc79e`](https://github.com/nuxt-modules/mcp-toolkit/commit/03dc79e59c58af6330f761b93f8ad46847db6612) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add optional `role` field (`'user'` | `'assistant'`) to prompt definitions. When a handler returns a plain string, this role is used for the auto-wrapped message (defaults to `'user'`).

- [#172](https://github.com/nuxt-modules/mcp-toolkit/pull/172) [`67235c8`](https://github.com/nuxt-modules/mcp-toolkit/commit/67235c84fe5c2a0fd023beec6a3ebd1a76b18998) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Add `description`, `instructions`, and `icons` to module options and `defineMcpHandler()`. `description` and `icons` are sent as part of `serverInfo` during MCP initialization for client UIs. `instructions` provides operational guidance for AI agents, typically injected into the model's system prompt.

- [#167](https://github.com/nuxt-modules/mcp-toolkit/pull/167) [`f526a9b`](https://github.com/nuxt-modules/mcp-toolkit/commit/f526a9b1430723eb1ef6cfc749fcc5c881ee96e3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Allow prompt handlers to return a simple `string`, automatically wrapped into `{ messages: [{ role: 'user', content: { type: 'text', text } }] }`. The full `GetPromptResult` return type is still supported.

- [#164](https://github.com/nuxt-modules/mcp-toolkit/pull/164) [`0a53d41`](https://github.com/nuxt-modules/mcp-toolkit/commit/0a53d414d24d43b01ccfcf4902b6a8fc87fee2c3) Thanks [@HugoRCD](https://github.com/HugoRCD)! - Allow tool handlers to return simplified values (`string`, `number`, `boolean`, object, array) that are automatically wrapped into `CallToolResult`. Thrown errors (including H3 errors via `createError()`) are caught and converted to `isError` results. Auto-generate fallback `content` for `isError` and `structuredContent` responses. Deprecate `textResult`, `jsonResult`, and `errorResult` helpers in favor of native returns.
