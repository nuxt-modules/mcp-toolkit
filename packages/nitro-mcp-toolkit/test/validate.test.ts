import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import { z } from 'zod'
import {
  createMcpHandler,
  defineMcpEvent,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'

// A clash would otherwise first show up as an HTTP 500 on the first call,
// with the cause absent from the message the client receives.
describe('createMcpHandler validation', () => {
  it('rejects two tools sharing a name', () => {
    expect(() =>
      createMcpHandler({
        tools: [
          defineMcpTool({ name: 'greet', handler: () => 'first' }),
          defineMcpTool({ name: 'greet', handler: () => 'second' }),
        ],
      }),
    ).toThrow(/Tools must have unique names, but "greet" is used twice/)
  })

  it('allows the same name across different kinds', () => {
    expect(() =>
      createMcpHandler({
        tools: [defineMcpTool({ name: 'review', handler: () => 'ok' })],
        prompts: [defineMcpPrompt({ name: 'review', handler: () => 'ok' })],
      }),
    ).not.toThrow()
  })

  it('rejects two resources answering the same URI', () => {
    expect(() =>
      createMcpHandler({
        resources: [
          defineMcpResource({ name: 'a', uri: 'docs://readme', handler: () => 'a' }),
          defineMcpResource({ name: 'b', uri: 'docs://readme', handler: () => 'b' }),
        ],
      }),
    ).toThrow(/Resources must answer distinct URIs, but "docs:\/\/readme" is used twice/)
  })

  it('rejects a definition with a blank name', () => {
    expect(() =>
      createMcpHandler({ tools: [defineMcpTool({ name: '  ', handler: () => 'ok' })] }),
    ).toThrow(/A tool was defined without a name/)
  })

  it('reports every problem at once', () => {
    const build = () =>
      createMcpHandler({
        tools: [
          defineMcpTool({ name: 'greet', handler: () => 'a' }),
          defineMcpTool({ name: 'greet', handler: () => 'b' }),
          defineMcpTool({ name: '', handler: () => 'c' }),
        ],
      })

    expect(build).toThrow(/without a name/)
    expect(build).toThrow(/used twice/)
  })

  it('accepts an empty server', () => {
    expect(() => createMcpHandler()).not.toThrow()
  })

  // Two files sharing a name is the mistake discovery makes easy to commit, so
  // the message has to say which files to go and look at.
  it('names the files behind a clash between discovered definitions', () => {
    const greet = defineMcpTool({ name: 'greet', handler: () => 'ok' })

    expect(() =>
      createMcpHandler({
        tools: [
          { ...greet, source: { file: 'tools/greet.ts' } },
          { ...greet, source: { file: 'tools/admin/greet.ts' } },
        ],
      }),
    ).toThrow(/"greet" is used twice \(tools\/greet\.ts, tools\/admin\/greet\.ts\)/)
  })

  it('says where a nameless definition came from', () => {
    const nameless = defineMcpTool({ handler: () => 'ok' })

    expect(() =>
      createMcpHandler({ tools: [{ ...nameless, source: { file: 'tools/index.ts' } }] }),
    ).toThrow(/A tool was defined without a name \(tools\/index\.ts\)/)
  })

  // A 0.x tool passed a raw Zod shape; without the check, every request to the
  // endpoint failed with "Cannot read properties of undefined (reading 'vendor')".
  it('names the definition and file whose schema is a raw shape', () => {
    const echo = defineMcpTool({
      inputSchema: { text: z.string() } as never,
      handler: () => 'ok',
    })

    expect(() =>
      createMcpHandler({
        tools: [{ ...echo, name: 'echo', source: { file: 'tools/echo.ts' } }],
      }),
    ).toThrow(
      'Invalid MCP definitions:\n  - In the tool "echo" (tools/echo.ts), `inputSchema` is not a Standard Schema.' +
        ' Wrap a raw shape such as `{ text: z.string() }` in `z.object()`.',
    )
  })

  it('checks every schema a definition accepts', () => {
    const shape = { text: z.string() } as never
    const build = () =>
      createMcpHandler({
        tools: [
          defineMcpTool({ name: 'out', outputSchema: shape, handler: () => shape }),
          defineMcpTool({ inputSchema: shape, handler: () => 'ok' }),
        ],
        prompts: [defineMcpPrompt({ name: 'ask', inputSchema: shape, handler: () => 'ok' })],
        events: [
          defineMcpEvent({ name: 'changed', inputSchema: shape, payloadSchema: shape }),
          defineMcpEvent({ name: 'closed', payloadSchema: 'closed' as never }),
        ],
      })

    expect(build).toThrow(/In the tool "out", `outputSchema` is not a Standard Schema/)
    expect(build).toThrow(/In a tool, `inputSchema` is not a Standard Schema/)
    expect(build).toThrow(/A tool was defined without a name/)
    expect(build).toThrow(/In the prompt "ask", `inputSchema` is not a Standard Schema/)
    expect(build).toThrow(/In the event "changed", `inputSchema` is not a Standard Schema/)
    expect(build).toThrow(/In the event "changed", `payloadSchema` is not a Standard Schema/)
    expect(build).toThrow(/In the event "closed", `payloadSchema` is not a Standard Schema/)
  })

  // One such schema answered every `tools/list` with a bare "Internal error",
  // naming neither the tool nor the reason.
  it('names the definition whose schema cannot become JSON Schema', () => {
    const lowered = v.object({ query: v.pipe(v.string(), v.toLowerCase()) })
    const search = defineMcpTool({ inputSchema: lowered, handler: ({ query }) => query })
    const build = () =>
      createMcpHandler({
        tools: [
          { ...search, name: 'search', source: { file: 'tools/search.ts' } },
          defineMcpTool({ name: 'echo', outputSchema: lowered, handler: () => ({ query: 'a' }) }),
        ],
      })

    expect(build).toThrow(
      'Invalid MCP definitions:\n  - In the tool "search" (tools/search.ts), `inputSchema` cannot become JSON Schema:' +
        ' The "to_lower_case" action cannot be converted to JSON Schema.',
    )
    expect(build).toThrow(/In the tool "echo", `outputSchema` cannot become JSON Schema/)
  })

  it('accepts Standard Schemas from any library', () => {
    expect(() =>
      createMcpHandler({
        tools: [
          defineMcpTool({
            name: 'zod',
            inputSchema: z.object({ text: z.string() }),
            outputSchema: z.string(),
            handler: ({ text }) => text,
          }),
          defineMcpTool({
            name: 'valibot',
            inputSchema: v.object({ text: v.string() }),
            handler: ({ text }) => text,
          }),
        ],
      }),
    ).not.toThrow()
  })
})
