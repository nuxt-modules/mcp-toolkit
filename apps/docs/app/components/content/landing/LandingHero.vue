<script setup lang="ts">
import { useClipboard } from '@vueuse/core'

interface HeroLink {
  label: string
  to?: string
}

const props = defineProps<{
  badge?: HeroLink
  command?: string
  installCommand?: string
  linkLabel?: string
  linkTo?: string
  secondary?: HeroLink
}>()

const { copy, copied } = useClipboard()

function copySkillsCommand() {
  if (!props.command) return
  copy(props.command)
}
</script>

<template>
  <UPageHero
    orientation="horizontal"
    :ui="{
      root: 'relative overflow-hidden',
      container: 'py-20 sm:py-28 lg:py-36',
      wrapper: 'lg:w-[600px] relative z-10',
      headline: 'mb-4 justify-start',
      title: 'text-left max-w-xl text-pretty leading-[1.12] font-normal tracking-tight text-3xl sm:text-4xl lg:text-5xl pb-2',
      description: 'text-left mt-3 text-base sm:text-lg max-w-xl text-pretty text-muted',
      links: 'mt-6 justify-start gap-3 flex-wrap items-center',
    }"
  >
    <template
      v-if="badge"
      #headline
    >
      <NuxtLink
        v-if="badge.to"
        :to="badge.to"
        class="inline-flex items-center gap-2 border border-default bg-default/80 backdrop-blur-xs px-3 py-1 font-mono text-xs text-muted hover:border-primary/60 hover:text-highlighted transition-colors motion-reduce:transition-none"
      >
        <span class="size-1.5 bg-primary lp-beacon" />
        <span>{{ badge.label }}</span>
        <UIcon
          name="i-lucide-arrow-right"
          class="size-3.5 text-primary"
        />
      </NuxtLink>
      <span
        v-else
        class="inline-flex items-center gap-2 border border-default bg-default/80 backdrop-blur-xs px-3 py-1 font-mono text-xs text-muted"
      >
        <span class="size-1.5 bg-primary lp-beacon" />
        <span>{{ badge.label }}</span>
      </span>
    </template>

    <template #title>
      <ChromaText>
        <slot
          name="title"
          mdc-unwrap="p"
        />
      </ChromaText>
    </template>

    <template #description>
      <slot
        name="description"
        mdc-unwrap="p"
      />
    </template>

    <template #links>
      <UInputCopy
        v-if="installCommand"
        :value="installCommand"
      />
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          v-if="linkTo"
          :label="linkLabel || 'Get Started'"
          :to="linkTo"
          size="lg"
          trailing-icon="i-lucide-arrow-right"
        />
        <UButton
          v-if="secondary?.to && secondary?.label"
          :label="secondary.label"
          :to="secondary.to"
          size="lg"
          color="neutral"
          variant="outline"
        />
      </div>

      <div
        v-if="command"
        class="w-full pt-2"
      >
        <button
          type="button"
          class="group inline-flex items-center gap-2 font-mono text-xs transition-colors motion-reduce:transition-none cursor-copy focus-visible:outline-2 focus-visible:outline-primary"
          :class="copied ? 'text-primary' : 'text-muted hover:text-highlighted'"
          :aria-label="copied ? 'Copied Agent Skills command' : `Copy command: ${command}`"
          @click="copySkillsCommand"
        >
          <span class="text-dimmed">$</span>
          <span>{{ copied ? 'Copied Agent Skills command' : command }}</span>
          <UIcon
            :name="copied ? 'i-lucide-check' : 'i-lucide-copy'"
            class="size-3.5 opacity-60 group-hover:opacity-100"
          />
        </button>
      </div>
    </template>

    <div
      aria-hidden="true"
      class="hidden md:block absolute inset-0 z-[1] pointer-events-none bg-linear-to-r from-default via-default/88 via-40% to-transparent to-68%"
    />
    <div
      aria-hidden="true"
      class="hidden md:block absolute inset-x-0 bottom-0 h-20 z-[1] pointer-events-none bg-linear-to-t from-default to-transparent"
    />

    <HeroShader class="hidden md:block absolute inset-0 z-0 pointer-events-none" />
  </UPageHero>
</template>
