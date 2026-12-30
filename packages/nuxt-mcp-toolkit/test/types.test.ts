import { expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { canRequestInput, createMcpHandler, defineMcpTool, defineRequestState, getElicitedContent, getInputResponses, getMissingInputs, getSupportedInputs, inputRequired, mcpElicit, toolResult } from '@nuxtjs/mcp-toolkit/server'
import type { McpEvent } from '@nuxtjs/mcp-toolkit/server'
import { sdkEngine } from 'nitro-mcp-toolkit/engines/sdk'
import { auditMcpHandler, invokeMcpTool, structuredOf, toAiSdkTools } from '@nuxtjs/mcp-toolkit/testing'
import type { McpAuditReport, McpAiSdkToolSet, McpFetchHandler } from '@nuxtjs/mcp-toolkit/testing'
import type { H3Event } from 'h3/generic'
import type { ModuleOptions } from '../src/module'

it('infers enum output through the Nuxt server export', () => {
  const tool = defineMcpTool({
    inputSchema: z.object({ available: z.boolean() }),
    outputSchema: z.object({ status: z.enum(['ok', 'degraded']), checks: z.array(z.enum(['ok', 'degraded'])) }),
    handler: async ({ available }, event) => {
      expectTypeOf(available).toEqualTypeOf<boolean>()
      expectTypeOf(event).toEqualTypeOf<McpEvent>()
      return { status: available ? 'ok' : 'degraded', checks: ['ok'] }
    },
  })
  expectTypeOf(tool.kind).toEqualTypeOf<'tool'>()
})

it('gives tool handlers a web-standard request inside a Nitro 2 host', () => {
  expectTypeOf<McpEvent['req']>().toEqualTypeOf<H3Event['req']>()
  defineMcpTool({
    handler: (event) => {
      expectTypeOf(event.req).toExtend<Request>()
      return event.req.headers.get('x-demo')
    },
  })
})

it('accepts MCP events in the engine continuation helpers in a Nitro 2 host', () => {
  const requests = {
    profile: mcpElicit({
      message: 'What is your name?',
      requestedSchema: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    }),
  }
  const state = defineRequestState<{ step: number }>({
    key: 'continuation-type-test-key-32-bytes',
    bind: event => event.req.headers.get('x-user') ?? 'test-user',
  })

  defineMcpTool({
    handler: async (event) => {
      const responses = getInputResponses(event, requests)
      expectTypeOf(responses.profile?.content?.name).toEqualTypeOf<string | undefined>()
      const content = getElicitedContent(event, requests, 'profile')
      expectTypeOf(content?.name).toEqualTypeOf<string | undefined>()
      expectTypeOf(getElicitedContent<{ name: string }>(event, 'profile')?.name).toEqualTypeOf<string | undefined>()
      expectTypeOf(getSupportedInputs(event, requests)).toEqualTypeOf<Partial<typeof requests>>()
      expectTypeOf(getMissingInputs(event, requests)).toEqualTypeOf<Partial<typeof requests>>()
      const payload = await state.open(event)
      if (!content && canRequestInput(event, requests.profile)) {
        return inputRequired(event, {
          inputRequests: requests,
          requestState: await state.seal({ step: payload?.step ?? 1 }, event),
        })
      }
      return content?.name ?? 'No name'
    },
  })
})

it('accepts a composed Nuxt handler in the shared test client', () => {
  const handler = createMcpHandler()
  expectTypeOf(handler).toExtend<McpFetchHandler>()
  expectTypeOf(auditMcpHandler(handler)).toEqualTypeOf<Promise<McpAuditReport>>()
  expectTypeOf(toAiSdkTools(handler)).toEqualTypeOf<Promise<McpAiSdkToolSet>>()
  const tool = defineMcpTool({
    outputSchema: z.object({ ok: z.boolean() }),
    handler: () => toolResult({ content: [], structuredContent: { ok: true } }),
  })
  expectTypeOf(invokeMcpTool(tool)).toExtend<Promise<{ content: unknown[] }>>()
  expectTypeOf(structuredOf<{ ok: boolean }>({ structuredContent: { ok: true } })).toEqualTypeOf<{ ok: boolean }>()
})

it('accepts another engine in the Nuxt createMcpHandler', () => {
  const handler = createMcpHandler({ name: 'sdk' }, { engine: sdkEngine })
  expectTypeOf(handler.definitions).toEqualTypeOf(createMcpHandler().definitions)
})

it('keeps oauth out of nuxt.config options', () => {
  expectTypeOf<ModuleOptions>().not.toHaveProperty('oauth')
  expectTypeOf<NonNullable<ModuleOptions['servers']>[string]>().not.toHaveProperty('oauth')
})
