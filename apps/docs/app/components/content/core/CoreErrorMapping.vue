<script setup lang="ts">
import { ref } from 'vue'

interface Case {
  id: string
  label: string
  kind: 'tool' | 'protocol'
  code: string[]
  wire: string[]
  model: string
  observer: string
}

const cases: Case[] = [
  {
    id: 'error',
    label: 'throw Error',
    kind: 'tool',
    code: ['// a library error, such as a failed query', 'throw new Error(\'relation "invoices" does not exist\')'],
    wire: ['isError: true', '[500] mcp.TOOL_FAILED: The tool "get-report" failed on the server.', 'Why: The tool threw an error that is not meant for the client, so its details stay in the server logs.', 'Fix: Try again later, or continue without this tool. Server developers: throw an H3 or evlog error for a message the client should read.', 'More info: https://mcp-toolkit.nuxt.dev/1.x/reference/errors#mcptool_failed'],
    model: 'Learns only that the tool failed. The original message is logged on the server, and sent only when NODE_ENV is development.',
    observer: 'error',
  },
  {
    id: 'h3',
    label: 'H3 createError',
    kind: 'tool',
    code: ['throw createError({', '  status: 404,', '  message: \'Order not found\',', '  data: { id },', '})'],
    wire: ['isError: true', '[404] Order not found', '{"id":"A-19"}'],
    model: 'Reads the status, the message, and the serialized data.',
    observer: 'error',
  },
  {
    id: 'evlog',
    label: 'evlog createError',
    kind: 'tool',
    code: ['throw createError({', '  status: 402,', '  message: \'Payment failed\',', '  why: \'The card was declined\',', '  fix: \'Ask the user for another card\',', '  link: \'https://example.com/errors/payment\',', '})'],
    wire: ['isError: true', '[402] Payment failed', 'Why: The card was declined', 'Fix: Ask the user for another card', 'More info: https://example.com/errors/payment'],
    model: 'Reads the why and the fix on their own lines, so it knows what to try next.',
    observer: 'error',
  },
  {
    id: 'returned',
    label: 'return isError',
    kind: 'tool',
    code: ['return {', '  isError: true,', '  content: [{ type: \'text\', text: \'Imported 18 of 20 rows.', '    Rows 4 and 11 have no email.\' }],', '}'],
    wire: ['isError: true', 'Imported 18 of 20 rows. Rows 4 and 11 have no email.'],
    model: 'Reads the result as you built it.',
    observer: 'tool_error',
  },
  {
    id: 'invalid',
    label: 'invalid arguments',
    kind: 'tool',
    code: ['// the client sent { query: \'bug\', limit: 500 }', '// the handler does not run'],
    wire: ['isError: true', 'Invalid input: limit: Too big: expected number to be <=100'],
    model: 'Reads each invalid field by path, and usually calls again with corrected arguments.',
    observer: 'none: no handler ran',
  },
  {
    id: 'scope',
    label: 'missing scope',
    kind: 'protocol',
    code: ['// scopes: [\'admin\'], the token has only \'read\'', '// the handler does not run'],
    wire: ['JSON-RPC error -32003', 'The tool "ban-user" requires admin.', 'data: { requiredScopes: ["admin"], missingScopes: ["admin"] }'],
    model: 'Usually never sees it as conversation content. The client can ask the user to sign in again with the missing scope.',
    observer: 'refused',
  },
  {
    id: 'unknown',
    label: 'unknown tool',
    kind: 'protocol',
    code: ['// the client called a tool no server defines'],
    wire: ['JSON-RPC error -32602', 'Tool not found'],
    model: 'Usually never sees it as conversation content: the request itself was wrong.',
    observer: 'none: no handler ran',
  },
]

const selectedId = ref('error')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="What the client receives for each kind of tool failure"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">tools/call failures</span>
      <span class="font-mono text-[11px] text-dimmed">Select what happened</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Failures"
      >
        <button
          v-for="item in cases"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === item.id"
          class="flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === item.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = item.id"
        >
          <span
            class="size-1.5 rounded-full"
            :class="item.kind === 'tool' ? 'bg-error' : 'bg-warning'"
          />
          {{ item.label }}
        </button>
      </div>

      <div
        class="mt-3 grid"
        role="tabpanel"
      >
        <div
          v-for="item in cases"
          :key="item.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: item.id !== selectedId }"
          :aria-hidden="item.id !== selectedId"
        >
          <div
            class="grid gap-3 lg:grid-cols-2"
          >
            <div class="min-w-0 border border-default">
              <div class="border-b border-default px-3 py-1.5 font-mono text-[11px] text-dimmed">
                In the handler
              </div>
              <pre class="whitespace-pre-wrap break-words bg-muted/30 px-3 py-2 font-mono text-[11px] leading-relaxed text-default"><div
                v-for="(line, index) in item.code"
                :key="`${item.id}-${index}`"
                :class="line.startsWith('//') ? 'text-dimmed' : ''"
              >{{ line }}</div></pre>
            </div>
            <div class="min-w-0 border border-default">
              <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-1.5 font-mono text-[11px]">
                <span class="text-dimmed">The client receives</span>
                <span :class="item.kind === 'tool' ? 'text-error' : 'text-warning'">
                  {{ item.kind === 'tool' ? 'tool error' : 'protocol error' }}
                </span>
              </div>
              <pre class="whitespace-pre-wrap break-words bg-muted/30 px-3 py-2 font-mono text-[11px] leading-relaxed text-highlighted"><div
                v-for="(line, index) in item.wire"
                :key="`${item.id}-wire-${index}`"
                :class="index === 0 ? (item.kind === 'tool' ? 'text-error' : 'text-warning') : ''"
              >{{ line }}</div></pre>
            </div>
          </div>

          <dl class="mt-3 grid gap-3 text-xs md:grid-cols-[1fr_minmax(0,14rem)]">
            <div>
              <dt class="font-mono text-[11px] text-dimmed">
                The model
              </dt>
              <dd class="mt-1 leading-relaxed text-default">
                {{ item.model }}
              </dd>
            </div>
            <div class="border border-default bg-muted/30 p-2.5 font-mono text-[11px]">
              <dt class="text-dimmed">
                Observer outcome
              </dt>
              <dd class="mt-1 text-highlighted">
                {{ item.observer }}
              </dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  </figure>
</template>
