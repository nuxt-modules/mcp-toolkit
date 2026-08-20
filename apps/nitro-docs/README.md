# Nitro MCP Toolkit Docs

Documentation site for [`nitro-mcp-toolkit`](../../packages/nitro-mcp-toolkit), built with [Docus](https://docus.dev).

The landing page hero renders a WebGPU shader (`app/utils/nitro.wgsl`) through [vgpu](https://vgpu.labs.vercel.dev) — energy filaments streaming through the Nitro brand gradient. Browsers without WebGPU simply skip it.

## Development

```bash
pnpm install
pnpm dev:nitro-docs
```

## Shader workflow

The shader can be validated and rendered headless, no browser needed:

```bash
npx vgpu check app/utils/nitro.wgsl --require-validation
```
