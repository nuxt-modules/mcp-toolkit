![Nuxt MCP Toolkit](https://raw.githubusercontent.com/nuxt-modules/mcp-toolkit/main/assets/banner.jpg)

[![Install MCP in Cursor](https://mcp-toolkit.nuxt.dev/mcp/badge.svg)](https://mcp-toolkit.nuxt.dev/mcp/deeplink)
[![Install MCP in VS Code](https://mcp-toolkit.nuxt.dev/mcp/badge.svg?ide=vscode)](https://mcp-toolkit.nuxt.dev/mcp/deeplink?ide=vscode)

# Nuxt MCP Toolkit

<!-- automd:badges color="black" license name="@nuxtjs/mcp-toolkit" -->

[![npm version](https://img.shields.io/npm/v/@nuxtjs/mcp-toolkit?color=black)](https://npmjs.com/package/@nuxtjs/mcp-toolkit)
[![npm downloads](https://img.shields.io/npm/dm/@nuxtjs/mcp-toolkit?color=black)](https://npm.chart.dev/@nuxtjs/mcp-toolkit)
[![license](https://img.shields.io/github/license/nuxt-modules/mcp-toolkit?color=black)](https://github.com/nuxt-modules/mcp-toolkit/blob/main/LICENSE)

<!-- /automd -->

A Nuxt module to easily create a [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server directly in your Nuxt application. Define MCP tools, resources, and prompts with zero configuration - just create files and they're automatically discovered and registered.

The 1.0 beta uses the shared Nitro MCP runtime and requires Nuxt 4.6 or later. Use complete Standard Schema inputs, explicit request events, and independent endpoint directories; see the [Nuxt package guide](packages/nuxt-mcp-toolkit/README.md) and [beta migration guide](apps/docs/content/1.getting-started/6.migration.md). Built-in MCP Apps are deferred.

## ✨ Features

<!-- automd:file src=".github/snippets/features.md" -->

- 🎯 **Zero Configuration** - Automatic discovery of tools, resources, and prompts
- 📦 **File-based** - Organize definitions in intuitive directory structures
- 🚀 **Independent Endpoints** - Give each MCP server its own definitions and authentication
- 🔍 **Built-in Inspector** - Visual debugging tool in Nuxt DevTools
- 📝 **TypeScript First** - Full type safety with auto-imports
- 🔒 **Schema Validation** - Typed inputs and outputs with Standard Schema libraries
- 🤖 **Agent Discovery** - Advertises your server in `llms.txt` when `nuxt-llms` is registered

<!-- /automd -->

## 🧩 Agent Skills

Nuxt MCP Toolkit provides [Agent Skills](https://agentskills.io/) to help AI coding assistants build and manage MCP servers in your Nuxt application.

### Installation

Install the skill from the published documentation site ([Docus Agent Skills](https://docus.dev/en/ai/skills)):

```bash
npx skills add https://mcp-toolkit.nuxt.dev/1.x
```

### What it does

Once installed, your AI assistant will:
- Setup and configure MCP servers in your Nuxt apps
- Create tools, resources, and prompts following best practices
- Review your MCP implementation for anti-patterns and improvements
- Troubleshoot auto-imports, endpoints, and validation issues
- Create eval suites to verify tool selection

### Examples

```
Setup an MCP server in my Nuxt app
Create a tool to fetch user data
Review my MCP implementation
```

[Learn more about the skill →](https://mcp-toolkit.nuxt.dev/1.x/getting-started/agent-skills)

## 🚀 Installation

<!-- automd:file src=".github/snippets/installation.md" -->

This branch documents the 1.0 beta API and requires Nuxt 4.6 or later. Install the beta explicitly:

```sh
pnpm add @nuxtjs/mcp-toolkit@beta zod
```

Before the first beta publication, use the exact package-preview command from the reviewed PR. An unversioned install selects stable 0.x while `latest` remains there.

Register the module and create typed definitions using the [Nuxt package guide](packages/nuxt-mcp-toolkit/README.md). Existing applications should follow the [migration guide](apps/docs/content/1.getting-started/6.migration.md).

<!-- /automd -->

## 📖 Documentation

📖 **[Full Documentation →](https://mcp-toolkit.nuxt.dev/1.x)**

## 🤝 Contributing

<!-- automd:file src=".github/snippets/contributing.md" -->

Contributions are welcome! Feel free to open an issue or submit a pull request.

```bash
# Install dependencies
pnpm install

# Generate type stubs
pnpm run dev:prepare

# Start the playground
pnpm run dev

# Run tests
pnpm run test
```

<!-- /automd -->

## ❓ Questions & Support

<!-- automd:file src=".github/snippets/support.md" -->

- **Issues**: [Open an issue](https://github.com/nuxt-modules/mcp-toolkit/issues) for bugs or feature requests
- **X**: Follow [@hugorcd](https://twitter.com/hugorcd) for updates

<!-- /automd -->

## 📄 License

<!-- automd:file src=".github/snippets/license.md" -->

Published under the [MIT](https://github.com/nuxt-modules/mcp-toolkit/blob/main/LICENSE) license.

Made by [@HugoRCD](https://github.com/HugoRCD) and [community](https://github.com/nuxt-modules/mcp-toolkit/graphs/contributors) 💛

<a href="https://github.com/nuxt-modules/mcp-toolkit/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=nuxt-modules/mcp-toolkit" />
</a>

<!-- /automd -->
