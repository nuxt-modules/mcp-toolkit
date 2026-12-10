import { describe, expect, it } from 'vitest'
import {
  MODERN_PROTOCOL_VERSION,
  canCreateTask,
  createMcpHandler,
  defineMcpTool,
  mcpTask,
  mcpTasks,
} from '../src/runtime/index.ts'
import type { McpHandler, McpTasksOptions } from '../src/runtime/index.ts'

const TASKS = 'io.modelcontextprotocol/tasks'

async function rpc(
  handler: McpHandler,
  method: string,
  params: Record<string, unknown> = {},
  {
    declare = true,
    user = 'ada',
    waitUntil,
  }: { declare?: boolean; user?: string; waitUntil?: (promise: Promise<unknown>) => void } = {},
) {
  const name = params.name ?? params.taskId
  const request = Object.assign(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': method,
        'x-user': user,
        ...(typeof name === 'string' ? { 'mcp-name': name } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
            'io.modelcontextprotocol/clientCapabilities': declare
              ? { extensions: { [TASKS]: {} } }
              : {},
          },
        },
      }),
    }),
    // What serverless runtimes attach so work can outlive the response.
    waitUntil ? { waitUntil } : {},
  )
  const response = await handler.fetch(request)
  const body = (await response.json()) as { result?: Record<string, any>; error?: { code: number } }
  return { status: response.status, ...body }
}

function taskEndpoint(options?: McpTasksOptions) {
  let finish!: (text: string) => void
  const done = new Promise<string>((resolve) => {
    finish = resolve
  })
  const handler = createMcpHandler({
    extensions: [mcpTasks(options)],
    tools: [
      defineMcpTool({
        name: 'render',
        handler: (event) =>
          canCreateTask(event)
            ? mcpTask(event, {
                statusMessage: 'Rendering',
                run: async (task) => {
                  const { confirm } = await task.requestInput({
                    confirm: { method: 'elicitation/create', params: { message: 'Go?' } },
                  })
                  return {
                    content: [{ type: 'text', text: `${await done} ${JSON.stringify(confirm)}` }],
                  }
                },
              })
            : 'rendered synchronously',
      }),
    ],
  })
  return { handler, finish }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('tasks extension', () => {
  it('advertises the extension on server/discover', async () => {
    const { handler } = taskEndpoint()
    const { result } = await rpc(handler, 'server/discover')
    expect(result?.capabilities.extensions).toEqual({ [TASKS]: {} })
  })

  it('does not advertise the extension to a 2025-era client, which cannot call its methods', async () => {
    const { handler } = taskEndpoint()
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'legacy', version: '1.0.0' },
          },
        }),
      }),
    )
    const body = await response.text()
    const message = JSON.parse(body.startsWith('{') ? body : body.slice(body.indexOf('{')))
    expect(message.result.capabilities).not.toHaveProperty('extensions')
  })

  it('runs a task from handle to result through input requests', async () => {
    const { handler, finish } = taskEndpoint()
    const created = await rpc(handler, 'tools/call', { name: 'render', arguments: {} })
    expect(created.result).toMatchObject({ resultType: 'task', statusMessage: 'Rendering' })
    const taskId = created.result!.taskId as string

    await settle()
    const parked = await rpc(handler, 'tasks/get', { taskId })
    expect(parked.result).toMatchObject({
      status: 'input_required',
      inputRequests: { confirm: { method: 'elicitation/create' } },
    })

    await rpc(handler, 'tasks/update', {
      taskId,
      inputResponses: { confirm: { action: 'accept' } },
    })
    finish('done')
    await settle()
    const completed = await rpc(handler, 'tasks/get', { taskId })
    expect(completed.result).toMatchObject({
      status: 'completed',
      result: { content: [{ type: 'text', text: 'done {"action":"accept"}' }] },
    })
  })

  it("keeps the request alive with the runtime's waitUntil until the task settles", async () => {
    const { handler, finish } = taskEndpoint()
    const kept: Promise<unknown>[] = []
    const created = await rpc(
      handler,
      'tools/call',
      { name: 'render', arguments: {} },
      { waitUntil: (promise) => kept.push(promise) },
    )
    const taskId = created.result!.taskId as string
    expect(kept).toHaveLength(1)

    let settled = false
    void kept[0]!.then(() => (settled = true))
    await settle()
    expect(settled).toBe(false)

    await rpc(handler, 'tasks/update', {
      taskId,
      inputResponses: { confirm: { action: 'accept' } },
    })
    finish('done')
    await kept[0]
    expect((await rpc(handler, 'tasks/get', { taskId })).result).toMatchObject({
      status: 'completed',
    })
  })

  it('answers a client that did not declare tasks directly, and refuses it the task methods', async () => {
    const { handler } = taskEndpoint()
    const direct = await rpc(
      handler,
      'tools/call',
      { name: 'render', arguments: {} },
      { declare: false },
    )
    expect(direct.result).toMatchObject({
      content: [{ type: 'text', text: 'rendered synchronously' }],
    })
    const refused = await rpc(handler, 'tasks/get', { taskId: 'any' }, { declare: false })
    expect(refused.error?.code).toBe(-32021)
  })

  it('cancels a task and hides a bound task from other callers', async () => {
    const { handler } = taskEndpoint({ bind: (event) => event.req.headers.get('x-user')! })
    const { result } = await rpc(handler, 'tools/call', { name: 'render', arguments: {} })
    const taskId = result!.taskId as string

    expect((await rpc(handler, 'tasks/get', { taskId }, { user: 'bob' })).error?.code).toBe(-32602)
    expect((await rpc(handler, 'tasks/cancel', { taskId })).result).toBeDefined()
    expect((await rpc(handler, 'tasks/get', { taskId })).result).toMatchObject({
      status: 'cancelled',
    })
  })

  describe('with shared storage, as on two serverless instances', () => {
    function sharedStorage() {
      const items = new Map<string, unknown>()
      return {
        getItem: (key: string) => structuredClone(items.get(key)) ?? null,
        setItem: (key: string, value: unknown) => void items.set(key, structuredClone(value)),
        removeItem: (key: string) => void items.delete(key),
        getKeys: (base: string) => [...items.keys()].filter((key) => key.startsWith(base)),
      }
    }

    function instances(extra: McpTasksOptions = {}) {
      const storage = sharedStorage()
      const options: McpTasksOptions = {
        storage,
        pollIntervalMs: 5,
        bind: (event) => event.req.headers.get('x-user')!,
        ...extra,
      }
      return { a: taskEndpoint(options), b: taskEndpoint(options), storage }
    }

    it('serves get and update on the instance that did not create the task', async () => {
      const { a, b, storage } = instances()
      const created = await rpc(a.handler, 'tools/call', { name: 'render', arguments: {} })
      const taskId = created.result!.taskId as string

      await settle()
      expect((await rpc(b.handler, 'tasks/get', { taskId })).result).toMatchObject({
        taskId,
        status: 'input_required',
        inputRequests: { confirm: { method: 'elicitation/create' } },
      })
      expect((await rpc(b.handler, 'tasks/get', { taskId }, { user: 'bob' })).error?.code).toBe(
        -32602,
      )

      await rpc(b.handler, 'tasks/update', {
        taskId,
        inputResponses: { confirm: { action: 'accept' } },
      })
      a.finish('done')
      await new Promise((resolve) => setTimeout(resolve, 30))
      const completed = (await rpc(b.handler, 'tasks/get', { taskId })).result
      expect(completed).toMatchObject({
        status: 'completed',
        result: { content: [{ type: 'text', text: 'done {"action":"accept"}' }] },
      })
      expect(completed).not.toHaveProperty('owner')

      await rpc(b.handler, 'tasks/update', {
        taskId,
        inputResponses: { confirm: { action: 'decline' } },
      })
      expect(storage.getKeys(`${taskId}:inbox:`)).toEqual([])
    })

    it('counts tasks against max while their first write is pending', async () => {
      const storage = sharedStorage()
      const slow = {
        ...storage,
        setItem: async (key: string, value: unknown) => {
          await settle()
          storage.setItem(key, value)
        },
      }
      const { handler } = taskEndpoint({ storage: slow, max: 1 })
      const [first, second] = await Promise.all([
        rpc(handler, 'tools/call', { name: 'render', arguments: {} }),
        rpc(handler, 'tools/call', { name: 'render', arguments: {} }),
      ])
      expect([first.result?.resultType, second.result?.resultType].filter(Boolean)).toEqual([
        'task',
      ])
    })

    it('cancels from the other instance and stops the run where it started', async () => {
      const { a, b } = instances()
      const kept: Promise<unknown>[] = []
      const created = await rpc(
        a.handler,
        'tools/call',
        { name: 'render', arguments: {} },
        { waitUntil: (promise) => kept.push(promise) },
      )
      const taskId = created.result!.taskId as string

      await rpc(b.handler, 'tasks/cancel', { taskId })
      expect((await rpc(b.handler, 'tasks/get', { taskId })).result).toMatchObject({
        status: 'cancelled',
      })
      await kept[0]
      expect((await rpc(a.handler, 'tasks/get', { taskId })).result).toMatchObject({
        status: 'cancelled',
      })
    })
  })

  it('refuses one mcpTasks() instance on two endpoints', () => {
    const tasks = mcpTasks()
    createMcpHandler({ extensions: [tasks] })
    expect(() => createMcpHandler({ extensions: [tasks] })).toThrow(/serves one endpoint/)
  })
})
