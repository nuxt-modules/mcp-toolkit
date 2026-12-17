import { describe, expect, it } from 'vitest'
import * as moduleEntry from '../src/module/index.ts'
import * as runtime from '../src/runtime/index.ts'
import * as install from '../src/runtime/install.ts'
import * as testing from '../src/testing/index.ts'

// The published surface is the one thing that cannot change without warning, so
// a diff here is the reminder to ship a changeset — or to put an export back.
describe('public exports', () => {
  it('exposes the runtime entry', () => {
    expect(Object.keys(runtime).sort()).toMatchInlineSnapshot(`
      [
        "EVENTS_EXTENSION",
        "MODERN_PROTOCOL_VERSION",
        "SKILLS_EXTENSION",
        "TASKS_EXTENSION",
        "audioResult",
        "authorizationServerMetadataUrl",
        "canCreateTask",
        "canRequestInput",
        "createMcpEventLog",
        "createMcpHandler",
        "createMcpOAuth",
        "defineMcpAuth",
        "defineMcpEngine",
        "defineMcpEvent",
        "defineMcpExtension",
        "defineMcpExtensions",
        "defineMcpObserver",
        "defineMcpPlugins",
        "defineMcpPrompt",
        "defineMcpResource",
        "defineMcpServer",
        "defineMcpTool",
        "defineRequestState",
        "getElicitedContent",
        "getInputResponses",
        "getMissingInputs",
        "getSupportedInputs",
        "hasClientExtension",
        "imageResult",
        "inputRequired",
        "isMcpExtension",
        "mcpElicit",
        "mcpElicitUrl",
        "mcpEventsRetryHandler",
        "mcpHooksObserver",
        "mcpRefusal",
        "mcpTask",
        "mcpTasks",
        "protectedResourceMetadataUrl",
        "requireClientExtension",
        "toolResult",
      ]
    `)
  })

  it('exposes the module entry', () => {
    expect(Object.keys(moduleEntry).sort()).toMatchInlineSnapshot(`
      [
        "default",
      ]
    `)
  })

  it('exposes the install entry', () => {
    expect(Object.keys(install).sort()).toMatchInlineSnapshot(`
      [
        "mcpAiCatalogHandler",
        "mcpInstallBadge",
        "mcpInstallLink",
        "mcpServerCardHandler",
      ]
    `)
  })

  it('exposes the testing entry', () => {
    expect(Object.keys(testing).sort()).toMatchInlineSnapshot(`
      [
        "auditMcpHandler",
        "createMcpTestClient",
        "createMockWebhookReceiver",
        "invokeMcpTool",
        "listMcpEvents",
        "pollMcpEvent",
        "streamMcpEvent",
        "structuredOf",
        "subscribeMcpEvent",
        "textOf",
        "toAiSdkTools",
        "unsubscribeMcpEvent",
        "verifyMcpWebhookSignature",
      ]
    `)
  })

  it('does not load nitro-mcp-toolkit/servers outside mcp()', async () => {
    await expect(import('../src/runtime/servers.ts')).rejects.toThrow(/provided by `mcp\(\)`/)
  })

  it('exposes the feedback feature on its own entry', async () => {
    expect(Object.keys(await import('../src/runtime/feedback.ts')).sort()).toEqual([
      'feedback',
      'sentry',
    ])
  })

  it('exposes Clerk MCP analytics on its own entry', async () => {
    expect(Object.keys(await import('../src/runtime/clerk.ts')).sort()).toEqual([
      'clerkAnalytics',
      'clerkFeedback',
    ])
  })

  it('exposes the SDK engine on its own entry', async () => {
    expect(Object.keys(await import('../src/runtime/engines/sdk.ts')).sort()).toEqual([
      'createMcpHandler',
      'sdkEngine',
    ])
  })

  it('exposes oauth connectors on their own entries', async () => {
    expect(Object.keys(await import('../src/runtime/oauth/clerk.ts')).sort()).toEqual(['clerk'])
    expect(Object.keys(await import('../src/runtime/oauth/better-auth.ts')).sort()).toEqual([
      'betterAuth',
    ])
    expect(Object.keys(await import('../src/runtime/oauth/okta.ts')).sort()).toEqual(['okta'])
    expect(Object.keys(await import('../src/runtime/oauth/workos.ts')).sort()).toEqual(['workos'])
  })
})
