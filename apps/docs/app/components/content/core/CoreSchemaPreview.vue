<script setup lang="ts">
import { ref } from 'vue'

type Field = 'query' | 'status' | 'limit'

interface Line {
  text: string
  field?: Field
  depth: number
}

const fields: { id: Field, required: boolean, handlerType: string, note: string }[] = [
  {
    id: 'query',
    required: true,
    handlerType: 'string',
    note: 'No .optional() or .default(), so it is required. .min(1) is published as minLength, and .describe() becomes the description the model reads.',
  },
  {
    id: 'status',
    required: false,
    handlerType: '\'open\' | \'closed\' | undefined',
    note: 'z.enum() is published as an enum, so the model picks a valid value. .optional() leaves it out of required, and the handler has to handle undefined.',
  },
  {
    id: 'limit',
    required: false,
    handlerType: 'number',
    note: '.int() becomes "integer" and the bounds become minimum and maximum. The default is published too, and applied before the handler runs, so it is never undefined.',
  },
]

const zod: Line[] = [
  { text: 'z.object({', depth: 0 },
  { text: 'query: z.string().min(1)', field: 'query', depth: 1 },
  { text: '.describe(\'Text to search for\'),', field: 'query', depth: 2 },
  { text: 'status: z.enum([\'open\', \'closed\'])', field: 'status', depth: 1 },
  { text: '.optional()', field: 'status', depth: 2 },
  { text: '.describe(\'Only issues in this state\'),', field: 'status', depth: 2 },
  { text: 'limit: z.number().int().min(1).max(100)', field: 'limit', depth: 1 },
  { text: '.default(20)', field: 'limit', depth: 2 },
  { text: '.describe(\'Maximum results\'),', field: 'limit', depth: 2 },
  { text: '})', depth: 0 },
]

const json: Line[] = [
  { text: '{', depth: 0 },
  { text: '"type": "object",', depth: 1 },
  { text: '"properties": {', depth: 1 },
  { text: '"query": {', field: 'query', depth: 2 },
  { text: '"type": "string",', field: 'query', depth: 3 },
  { text: '"minLength": 1,', field: 'query', depth: 3 },
  { text: '"description": "Text to search for"', field: 'query', depth: 3 },
  { text: '},', field: 'query', depth: 2 },
  { text: '"status": {', field: 'status', depth: 2 },
  { text: '"type": "string",', field: 'status', depth: 3 },
  { text: '"enum": ["open", "closed"],', field: 'status', depth: 3 },
  { text: '"description": "Only issues in this state"', field: 'status', depth: 3 },
  { text: '},', field: 'status', depth: 2 },
  { text: '"limit": {', field: 'limit', depth: 2 },
  { text: '"type": "integer",', field: 'limit', depth: 3 },
  { text: '"minimum": 1,', field: 'limit', depth: 3 },
  { text: '"maximum": 100,', field: 'limit', depth: 3 },
  { text: '"default": 20,', field: 'limit', depth: 3 },
  { text: '"description": "Maximum results"', field: 'limit', depth: 3 },
  { text: '}', field: 'limit', depth: 2 },
  { text: '},', depth: 1 },
  { text: '"required": ["query"]', field: 'query', depth: 1 },
  { text: '}', depth: 0 },
]

const selectedId = ref<Field>('query')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="How each field of a Zod input schema is published as JSON Schema"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">inputSchema → tools/list</span>
      <span class="font-mono text-[11px] text-dimmed">Select a field</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Schema fields"
      >
        <button
          v-for="field in fields"
          :key="field.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === field.id"
          class="flex items-center gap-1.5 border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === field.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = field.id"
        >
          {{ field.id }}
          <span class="text-dimmed">{{ field.required ? 'required' : 'optional' }}</span>
        </button>
      </div>

      <div
        class="mt-3 grid gap-3 lg:grid-cols-2"
        role="tabpanel"
      >
        <div class="min-w-0 border border-default">
          <div class="border-b border-default px-3 py-1.5 font-mono text-[11px] text-dimmed">
            Zod 4, in your tool
          </div>
          <pre class="overflow-x-auto bg-muted/30 py-2 font-mono text-[11px] leading-relaxed"><div
            v-for="(line, index) in zod"
            :key="index"
            class="border-l-2 pr-3 transition-colors motion-reduce:transition-none"
            :class="line.field === selectedId ? 'border-primary bg-primary/10 text-highlighted' : 'border-transparent text-dimmed'"
            :style="{ paddingLeft: `${0.75 + line.depth}rem` }"
          >{{ line.text }}</div></pre>
        </div>
        <div class="min-w-0 border border-default">
          <div class="border-b border-default px-3 py-1.5 font-mono text-[11px] text-dimmed">
            JSON Schema, what the model sees
          </div>
          <pre class="overflow-x-auto bg-muted/30 py-2 font-mono text-[11px] leading-relaxed"><div
            v-for="(line, index) in json"
            :key="index"
            class="border-l-2 pr-3 transition-colors motion-reduce:transition-none"
            :class="line.field === selectedId ? 'border-primary bg-primary/10 text-highlighted' : 'border-transparent text-dimmed'"
            :style="{ paddingLeft: `${0.75 + line.depth}rem` }"
          >{{ line.text }}</div></pre>
        </div>
      </div>

      <div
        class="mt-3 grid"
        role="tabpanel"
      >
        <div
          v-for="field in fields"
          :key="field.id"
          class="col-start-1 row-start-1"
          :class="{ invisible: field.id !== selectedId }"
          :aria-hidden="field.id !== selectedId"
        >
          <div class="grid gap-3 md:grid-cols-[minmax(0,16rem)_1fr]">
            <dl class="border border-default bg-muted/30 p-2.5 font-mono text-[11px]">
              <dt class="text-dimmed">
                The handler receives
              </dt>
              <dd class="mt-1 text-highlighted">
                {{ field.id }}: {{ field.handlerType }}
              </dd>
            </dl>
            <p class="text-xs leading-relaxed text-default">
              {{ field.note }}
            </p>
          </div>
        </div>
      </div>
    </div>
  </figure>
</template>
