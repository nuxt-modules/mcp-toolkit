import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Files that serve requests through `createMcpHandler`. Build, discovery and
// benchmark tests exercise wiring that does not depend on the engine.
const engineTests = [
  'anonymous',
  'auth',
  'browser-redirect',
  'cancellation',
  'clerk',
  'composition',
  'context',
  'eras',
  'enabled',
  'events',
  'events-sdk-client',
  'evlog',
  'feedback',
  'grouping',
  'intent',
  'meta',
  'notify',
  'observers',
  'oauth-runtime',
  'oauth',
  'origin',
  'posthog',
  'tracing',
  'prelaunch',
  'prompt',
  'resource',
  'results',
  'schema',
  'scopes',
  'server-info',
  'skills',
  'surface',
  'testing',
  'tool',
  'tasks',
  'tools-header',
  'valibot',
  'validate',
].map((name) => `test/${name}.test.ts`)

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 20_000,
    benchmark: { include: ['benchmarks/catalog.bench.ts'] },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**'],
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 90,
        lines: 90,
      },
    },
    projects: [
      { extends: true, test: { name: 'h3-mcp' } },
      {
        extends: true,
        resolve: {
          alias: [
            {
              find: /^\.\/engines\/h3-mcp\.ts$/,
              replacement: fileURLToPath(new URL('test/helpers/sdk-engine.ts', import.meta.url)),
            },
          ],
        },
        test: { name: 'sdk', include: engineTests, env: { MCP_TEST_ENGINE: 'sdk' } },
      },
    ],
  },
})
