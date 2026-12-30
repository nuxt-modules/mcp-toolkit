import { describe, expect, it } from 'vitest'
import {
  createMcpHandler,
  defineMcpPrompt,
  defineMcpResource,
  defineMcpTool,
} from '../src/runtime/index.ts'

const handler = createMcpHandler({
  tools: [
    defineMcpTool({
      name: 'purge',
      title: 'Purge Cache',
      description: 'Drops every cached entry.',
      group: 'admin',
      tags: ['destructive'],
      handler: () => 'purged',
    }),
    {
      ...defineMcpTool({ name: 'deep', handler: () => 'deep' }),
      source: { file: 'tools/nested/deep.ts', group: 'nested' },
    },
  ],
  resources: [
    defineMcpResource({ name: 'readme', uri: 'docs://readme', handler: () => 'Readme' }),
    defineMcpResource({
      name: 'page',
      uriTemplate: 'docs://{slug}',
      handler: () => 'Page',
    }),
  ],
  prompts: [defineMcpPrompt({ name: 'review', tags: ['slow'], handler: () => 'ok' })],
})

describe('handler.definitions', () => {
  it('lists everything the endpoint serves, as plain JSON', () => {
    expect(JSON.parse(JSON.stringify(handler.definitions))).toEqual([
      {
        kind: 'tool',
        name: 'purge',
        title: 'Purge Cache',
        description: 'Drops every cached entry.',
        group: 'admin',
        tags: ['destructive'],
      },
      { kind: 'tool', name: 'deep', group: 'nested', file: 'tools/nested/deep.ts' },
      { kind: 'resource', name: 'readme', uri: 'docs://readme' },
      { kind: 'resource', name: 'page', uri: 'docs://{slug}' },
      { kind: 'prompt', name: 'review', tags: ['slow'] },
    ])
  })

  it('cannot be altered by whoever reads it', () => {
    expect(Object.isFrozen(handler.definitions)).toBe(true)
  })
})
