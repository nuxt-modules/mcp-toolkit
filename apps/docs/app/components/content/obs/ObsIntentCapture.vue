<script setup lang="ts">
import { ref } from 'vue'

interface Capture {
  id: string
  argument: string
  option: string
  sent: string
  kept: string
  steps: string[]
  sinks: [string, string][]
}

const captures: Capture[] = [
  {
    id: 'intent',
    argument: 'context',
    option: 'intent: true',
    sent: '"Refund o_42 for jane@example.com"',
    kept: '"Refund o_42 for [REDACTED_EMAIL]"',
    steps: [
      'Removed from the arguments before the input schema validates them',
      'Scrubbed of tokens, emails, phone numbers, IPs, and card numbers',
      'Cut to 2,048 characters',
    ],
    sinks: [
      ['OpenTelemetry', 'mcp.tool.intent'],
      ['evlog', 'mcp.tool.intent'],
      ['PostHog', '$mcp_intent'],
      ['Observers', 'operation.intent'],
    ],
  },
  {
    id: 'model',
    argument: 'llm_model',
    option: 'model: true',
    sent: '"claude-sonnet-5-5"',
    kept: '{ name: "claude-sonnet-5-5", source: "self_reported" }',
    steps: [
      'Removed from the arguments before the input schema validates them',
      'Replaced by the model the client sends in _meta, when it sends one',
      'Scrubbed and cut to 256 characters; blank and unknown are dropped',
    ],
    sinks: [
      ['OpenTelemetry', 'mcp.client.model'],
      ['evlog', 'mcp.client.model'],
      ['PostHog', '$mcp_llm_model'],
      ['Observers', 'operation.model'],
    ],
  },
]

const selectedId = ref('intent')
</script>

<template>
  <figure
    class="my-6 border border-default bg-default not-prose"
    aria-label="How the intent and model arguments travel through a tool call"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default bg-muted/40 px-4 py-2">
      <span class="font-mono text-xs font-medium text-highlighted">tools/call refund</span>
      <span class="font-mono text-[11px] text-dimmed">Select an argument</span>
    </div>

    <div class="p-4">
      <div
        class="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Captured arguments"
      >
        <button
          v-for="capture in captures"
          :key="capture.id"
          type="button"
          role="tab"
          :aria-selected="selectedId === capture.id"
          class="border px-2.5 py-1 font-mono text-[11px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
          :class="selectedId === capture.id
            ? 'border-primary bg-primary/10 text-highlighted'
            : 'border-default bg-elevated/40 text-muted hover:border-accented'"
          @click="selectedId = capture.id"
        >
          {{ capture.argument }} <span class="text-dimmed">· {{ capture.option }}</span>
        </button>
      </div>

      <div
        class="grid mt-3"
        role="tabpanel"
      >
        <div
          v-for="capture in captures"
          :key="capture.id"
          class="col-start-1 row-start-1 grid gap-3 md:grid-cols-3"
          :class="{ invisible: capture.id !== selectedId }"
          :aria-hidden="capture.id !== selectedId"
        >
          <div class="border border-default bg-muted/30 p-2.5 font-mono text-[11px]">
            <div class="text-dimmed">
              The agent sends
            </div>
            <div class="mt-1.5 break-words text-default">
              {
            </div>
            <div class="break-words pl-3 text-dimmed">
              orderId: "o_42",
            </div>
            <div class="break-words pl-3 text-highlighted">
              {{ capture.argument }}: {{ capture.sent }}
            </div>
            <div class="text-default">
              }
            </div>
          </div>

          <ol class="flex flex-col gap-1.5 border border-default p-2.5 text-xs">
            <li class="font-mono text-[11px] text-dimmed">
              The toolkit
            </li>
            <li
              v-for="(step, index) in capture.steps"
              :key="`${capture.id}-${index}`"
              class="flex gap-2 leading-relaxed text-default"
            >
              <span class="font-mono text-[11px] text-dimmed">{{ index + 1 }}</span>
              {{ step }}
            </li>
            <li class="mt-1 break-words font-mono text-[11px] text-highlighted">
              {{ capture.kept }}
            </li>
          </ol>

          <dl class="border border-default bg-muted/30 p-2.5 font-mono text-[11px]">
            <div class="text-dimmed">
              Recorded as
            </div>
            <div
              v-for="[sink, field] in capture.sinks"
              :key="`${capture.id}-${sink}`"
              class="mt-1.5 flex justify-between gap-3"
            >
              <dt class="text-dimmed">
                {{ sink }}
              </dt>
              <dd class="truncate text-highlighted">
                {{ field }}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <p class="mt-3 text-xs leading-relaxed text-default">
        The handler receives <code class="font-mono text-[11px]">{ orderId: "o_42" }</code> only, so a strict schema still accepts the call.
      </p>
    </div>
  </figure>
</template>
