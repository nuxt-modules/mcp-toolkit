import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineBuildConfig } from 'obuild/config'

const AMBIENT = 'virtual.d.ts'
const REFERENCE = `/// <reference path="./${AMBIENT}" />`

export default defineBuildConfig({
  entries: [
    {
      type: 'bundle',
      input: [
        './src/runtime/index.ts',
        './src/runtime/engines/sdk.ts',
        './src/runtime/evlog.ts',
        './src/runtime/feedback.ts',
        './src/runtime/otel.ts',
        './src/runtime/posthog.ts',
        './src/runtime/install.ts',
        './src/runtime/vercel.ts',
        './src/runtime/oauth/clerk.ts',
        './src/runtime/oauth/better-auth.ts',
        './src/runtime/oauth/okta.ts',
        './src/runtime/oauth/workos.ts',
        './src/runtime/oauth/accounts.ts',
        './src/runtime/oauth/github.ts',
        './src/runtime/servers.ts',
        './src/module/index.ts',
        './src/module/nitro2.ts',
        './src/testing/index.ts',
      ],
      rolldown: {
        // Left unbundled so obuild's dts pass resolves these against the
        // consumer's own copies rather than inlining ours.
        external: [
          'nitro',
          'nitro/types',
          'nitropack/types',
          'h3',
          'h3-mcp',
          'jose',
          'pathe',
          'tinyglobby',
          '@modelcontextprotocol/client',
          '@modelcontextprotocol/server',
          '@opentelemetry/api',
          '@opentelemetry/sdk-trace-base',
          '@vercel/otel',
          'evlog',
          'evlog/toolkit',
        ],
      },
    },
  ],
  hooks: {
    // obuild externalizes every subpath of a peer dependency. `evlog/catalog` is
    // inlined instead, so the toolkit's error catalog works without evlog installed.
    rolldownConfig(config) {
      if (Array.isArray(config.external)) {
        config.external = config.external.filter(
          (entry) => !(entry instanceof RegExp && entry.source === '^evlog\\/'),
        )
      }
    },
    // The dts pass drops triple-slash references, so the declaration of the
    // modules `mcp()` generates has to be re-attached here. Without it, a
    // consumer's `import mcp from '#mcp/mcp/handler'` still resolves at runtime
    // and reads as an unresolved module in an editor.
    async end({ pkgDir }) {
      const types = join(pkgDir, 'dist/runtime/index.d.mts')
      const source = await readFile(join(pkgDir, 'src/runtime', AMBIENT), 'utf8')

      await writeFile(
        join(pkgDir, 'dist/runtime', AMBIENT),
        source.replace('./index.ts', './index.mjs'),
      )

      const emitted = await readFile(types, 'utf8')

      if (!emitted.includes(REFERENCE)) {
        await writeFile(types, `${REFERENCE}\n${emitted}`)
      }
    },
  },
})
