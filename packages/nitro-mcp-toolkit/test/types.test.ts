import { describe, expect, expectTypeOf, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { normalize } from 'pathe'
import ts from 'typescript'
import { z } from 'zod'
import {
  createMcpHandler,
  createMcpOAuth,
  defineMcpExtensions,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'
import type { CallToolResult, McpToolResult } from '../src/runtime/index.ts'
import type * as spec from '../src/runtime/spec.ts'
import type * as engine from 'h3-mcp'
// Type-only: the module exists once a build generates it, never here.
import type generated from '#mcp/admin-mcp/handler'
import type { mcp } from 'nitro-mcp-toolkit/servers'
import type {
  McpExtension,
  McpExtensionPlugin,
  McpDefinitionSummary,
  McpEvent,
  McpHandler,
  McpHandlerOptions,
  McpOAuth,
  McpPrompt,
  McpResource,
  McpTool,
  McpToolReturn,
} from '../src/runtime/index.ts'

const output = z.object({ bmi: z.number() })

it('rejects invalid output callbacks through the inferred overloads', () => {
  const file = normalize(fileURLToPath(new URL('./invalid-output.ts', import.meta.url)))
  const source = [
    "import { defineMcpTool, toolResult } from '../src/runtime/index.ts'",
    "import { z } from 'zod'",
    "const outputSchema = z.object({ status: z.enum(['ok', 'degraded']) })",
    "defineMcpTool({ outputSchema, handler: () => ({ status: 'unknown' }) })",
    'defineMcpTool({ outputSchema, handler: () => ({}) })',
    'defineMcpTool({ outputSchema, handler: async () => ({ status: 123 }) })',
    'defineMcpTool({ inputSchema: z.object({ id: z.string() }), outputSchema, handler: ({ id }) => ({ status: id }) })',
    "defineMcpTool({ outputSchema: z.object({ checks: z.array(outputSchema) }), handler: () => ({ checks: [{ status: 'unknown' }] }) })",
    'defineMcpTool({ outputSchema: z.object({ format: z.function({ output: z.string() }) }), handler: () => ({ format: 123 }) })',
    "defineMcpTool({ outputSchema, handler: () => toolResult({ content: [], structuredContent: { status: 'unknown' } }) })",
    "defineMcpTool({ outputSchema, handler: () => toolResult({ content: [{ type: 'text', text: 'no structured data' }] }) })",
  ].join('\n')
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    allowImportingTsExtensions: true,
  }
  const host = ts.createCompilerHost(options)
  const readFile = host.readFile
  host.readFile = (path) => (normalize(path) === file ? source : readFile(path))
  const program = ts.createProgram([file], options, host)
  const diagnostics = ts.getPreEmitDiagnostics(program)
  expect(
    diagnostics.map((diagnostic) => ({
      file: diagnostic.file && normalize(diagnostic.file.fileName),
      line:
        diagnostic.file && diagnostic.start !== undefined
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
          : undefined,
      code: diagnostic.code,
    })),
  ).toEqual([4, 5, 6, 7, 8, 9, 10, 11].map((line) => ({ file, line, code: 2769 })))
})

// Checked by `tsc` over `test/**`, not at runtime.
describe('tool typing', () => {
  it('infers handler arguments from the input schema', () => {
    defineMcpTool({
      name: 'greet',
      inputSchema: z.object({ name: z.string(), times: z.number() }),
      handler: (args, event) => {
        expectTypeOf(args).toEqualTypeOf<{ name: string; times: number }>()
        expectTypeOf(event).toEqualTypeOf<McpEvent>()
        expectTypeOf(event.context.oauth?.sub).toEqualTypeOf<string | undefined>()
        return 'ok'
      },
    })
  })

  it('passes only the event when no input schema is declared', () => {
    defineMcpTool({
      name: 'ping',
      handler: (event) => {
        expectTypeOf(event).toEqualTypeOf<McpEvent>()
        return 'pong'
      },
    })
  })

  it('narrows the return type to the output schema', () => {
    expectTypeOf<{ bmi: number }>().toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<CallToolResult>().not.toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<McpToolResult<{ bmi: number }>>().toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<McpToolResult<never>>().toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<McpToolResult<{ weight: number }>>().not.toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<McpToolResult>().not.toExtend<McpToolReturn<typeof output>>()

    // The whole point of declaring `outputSchema`: a mismatched shape, and the
    // loose values allowed without a schema, stop being valid returns.
    expectTypeOf<{ weight: number }>().not.toExtend<McpToolReturn<typeof output>>()
    expectTypeOf<string>().not.toExtend<McpToolReturn<typeof output>>()
  })

  it('infers literal output fields without callback annotations', () => {
    const health = z.object({ status: z.enum(['ok', 'degraded']) })
    const tool = defineMcpTool({
      outputSchema: health,
      handler: () => ({ status: 'ok' }),
    })
    expectTypeOf(tool).toEqualTypeOf<McpTool>()
    defineMcpTool({
      inputSchema: z.object({ available: z.boolean() }),
      outputSchema: health,
      handler: async ({ available }) => ({ status: available ? 'ok' : 'degraded' }),
    })
    defineMcpTool({
      outputSchema: z.object({ checks: z.array(health) }),
      handler: () => ({ checks: [{ status: 'ok' }, { status: 'degraded' }] }),
    })
    defineMcpTool({
      outputSchema: z.object({ statuses: z.array(z.enum(['ok', 'degraded'])) }),
      handler: async () => ({ statuses: ['ok', 'degraded'] }),
    })
  })

  it('accepts any plain value when no output schema is declared', () => {
    expectTypeOf<string>().toExtend<McpToolReturn<undefined>>()
    expectTypeOf<number>().toExtend<McpToolReturn<undefined>>()
    expectTypeOf<{ anything: true }>().toExtend<McpToolReturn<undefined>>()
  })
})

// The ambient declaration in `src/runtime/virtual.d.ts` is what spares an app
// from mapping the id itself, whatever route it mounted.
describe('the generated handler modules', () => {
  it('are typed for whichever route mounted them', () => {
    expectTypeOf<typeof generated>().toEqualTypeOf<McpHandler>()
  })

  it('types the /mcp instance on nitro-mcp-toolkit/servers', () => {
    expectTypeOf<typeof mcp>().toEqualTypeOf<McpHandler>()
  })
})

// Generated code imports the extensions file and is not typechecked with the app,
// so the helper is the only thing standing between a typo there and a runtime
// failure. It takes toolkit extensions and the plugins h3-mcp installs, and nothing narrower.
describe('the extensions convention', () => {
  it('checks the array server/mcp/extensions.ts exports', () => {
    expectTypeOf(defineMcpExtensions)
      .parameter(0)
      .toEqualTypeOf<readonly (McpExtension | McpExtensionPlugin)[]>()
    expectTypeOf(defineMcpExtensions([{ id: 'acme/stamp', settings: () => ({}) }])).toEqualTypeOf<
      readonly (McpExtension | McpExtensionPlugin)[]
    >()

    // The id is the key the extension is advertised under, so it is required.
    expectTypeOf<[{ settings: () => Record<string, never> }]>().not.toExtend<McpExtensionPlugin[]>()
  })
})

// Every option is one the toolkit maps onto its engine; passing the engine's
// own options through would make each of them public API.
it('lists the handler options the toolkit owns', () => {
  expectTypeOf<keyof McpHandlerOptions>().toEqualTypeOf<
    | 'name'
    | 'version'
    | 'title'
    | 'description'
    | 'icons'
    | 'websiteUrl'
    | 'browserRedirect'
    | 'instructions'
    | 'era'
    | 'session'
    | 'logging'
    | 'notifications'
    | 'limits'
    | 'origin'
    | 'auth'
    | 'oauth'
    | 'authorize'
    | 'onRefused'
    | 'anonymous'
    | 'toolEnabled'
    | 'tools'
    | 'resources'
    | 'prompts'
    | 'events'
    | 'eventsOptions'
    | 'skills'
    | 'extensions'
    | 'observers'
    | 'tracing'
    | 'feedback'
    | 'intent'
    | 'model'
  >()
})

// A definition is data: how the engine registers it is not reachable by name.
it('keeps engine registration off the definition shape', () => {
  expectTypeOf<Extract<keyof McpTool, string>>().toEqualTypeOf<
    | 'kind'
    | 'name'
    | 'title'
    | 'description'
    | 'group'
    | 'tags'
    | 'scopes'
    | 'public'
    | '_meta'
    | 'source'
  >()
})

it('exposes the OAuth fields', () => {
  expectTypeOf<Extract<keyof McpOAuth, string>>().toEqualTypeOf<
    | 'metadataPath'
    | 'auth'
    | 'metadataHandler'
    | 'authorizationServerHandler'
    | 'routesHandler'
    | 'scopes'
    | 'metadata'
  >()
})

it('types a handler created with oauth as having it', () => {
  const oauth = createMcpOAuth({
    resource: 'https://example.com/mcp',
    issuer: 'https://auth.example.com',
  })
  expectTypeOf(createMcpHandler({ oauth }).oauth).toEqualTypeOf<McpOAuth>()
  expectTypeOf(createMcpHandler({}).oauth).toEqualTypeOf<McpOAuth | undefined>()
})

describe('scope typing', () => {
  it('takes scopes on every kind of definition', () => {
    expectTypeOf(
      defineMcpTool({ name: 'remove', scopes: ['todos:write'], handler: () => 'ok' }),
    ).toEqualTypeOf<McpTool>()

    expectTypeOf(
      defineMcpResource({
        name: 'secret',
        uri: 'app://secret',
        scopes: ['files:read'],
        handler: () => 'ok',
      }),
    ).toEqualTypeOf<McpResource>()

    expectTypeOf(
      defineMcpPrompt({ name: 'review', scopes: ['code:read'], handler: () => 'ok' }),
    ).toEqualTypeOf<McpPrompt>()
  })

  it('reports them on what a handler says it serves', () => {
    expectTypeOf<McpDefinitionSummary['scopes']>().toEqualTypeOf<string[] | undefined>()
  })
})

// The toolkit owns its spec types; each must stay interchangeable with the engine's.
it('keeps the owned spec types interchangeable with h3-mcp 0.2.0', () => {
  expectTypeOf<spec.CallToolResult>().toEqualTypeOf<engine.CallToolResult>()
  expectTypeOf<spec.ContentBlock>().toEqualTypeOf<engine.ContentBlock>()
  expectTypeOf<spec.GetPromptResult>().toEqualTypeOf<engine.GetPromptResult>()
  expectTypeOf<spec.ReadResourceResult>().toEqualTypeOf<engine.ReadResourceResult>()
  expectTypeOf<spec.InputRequiredResult>().toEqualTypeOf<engine.InputRequiredResult>()
  expectTypeOf<spec.Icon>().toEqualTypeOf<engine.Icon>()
  expectTypeOf<spec.ToolAnnotations>().toEqualTypeOf<engine.ToolAnnotations>()
  expectTypeOf<spec.PromptArgument>().toEqualTypeOf<engine.PromptArgument>()
  expectTypeOf<spec.ResourceDescriptor>().toEqualTypeOf<engine.ResourceDescriptor>()
  expectTypeOf<spec.ClientCapabilities>().toEqualTypeOf<engine.ClientCapabilities>()
  expectTypeOf<spec.Implementation>().toEqualTypeOf<engine.Implementation>()
  expectTypeOf<spec.ElicitRequestedSchema>().toEqualTypeOf<engine.ElicitRequestedSchema>()
  expectTypeOf<spec.ElicitResult>().toEqualTypeOf<engine.ElicitResult>()
  expectTypeOf<spec.StandardTypedV1<string>>().toEqualTypeOf<engine.StandardTypedV1<string>>()
  expectTypeOf<
    spec.ElicitContentOf<{
      type: 'object'
      properties: { name: { type: 'string' }; age: { type: 'number' } }
      required: ['name']
    }>
  >().toEqualTypeOf<{ name: string; age?: number }>()
})
