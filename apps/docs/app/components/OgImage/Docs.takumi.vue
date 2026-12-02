<script lang="ts" setup>
const { title, description, headline, version, beta } = defineProps<{
  title?: string
  description?: string
  headline?: string
  version?: string
  beta?: boolean
}>()

// Each section keeps the same crop of the hero shader's flow, so its pages share one look.
const aurora = `/og/aurora-${[...(headline ?? '')].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5}.jpg`
</script>

<template>
  <div class="relative w-full h-full flex bg-[#060606]">
    <img
      :src="aurora"
      width="1200"
      height="600"
      class="absolute top-0 left-0 w-[1200px] h-[600px]"
    >
    <div class="absolute top-0 left-0 w-[1200px] h-[600px] bg-[linear-gradient(90deg,rgba(6,6,6,0.55)_0%,rgba(6,6,6,0.3)_50%,rgba(6,6,6,0)_80%)]" />
    <div class="absolute top-0 left-0 w-[1200px] h-[600px] bg-[linear-gradient(180deg,rgba(6,6,6,0)_30%,rgba(6,6,6,0.6)_62%,rgba(6,6,6,0.85)_100%)]" />
    <div class="relative flex flex-col w-full h-full px-[64px] pt-[56px] pb-[76px]">
      <McpMark :size="36" />
      <div class="flex-1 flex flex-col justify-end">
        <div class="flex items-center mb-4 text-[20px] text-zinc-300">
          <span>Nuxt MCP Toolkit</span>
          <div
            v-if="headline"
            class="w-[4px] h-[4px] mx-[12px] bg-zinc-500"
          />
          <span v-if="headline">{{ headline }}</span>
          <div class="w-[4px] h-[4px] mx-[12px] bg-zinc-500" />
          <span :class="beta ? 'text-[#00DC82]' : 'text-zinc-400'">{{ beta ? `${version} beta` : version }}</span>
        </div>
        <h1
          class="m-0 w-[1000px] text-[68px] font-medium leading-[1.04] tracking-[-0.04em] text-white line-clamp-2"
          style="text-wrap: balance"
        >
          {{ title }}
        </h1>
        <p
          v-if="description"
          class="m-0 mt-5 w-[1000px] text-[24px] leading-[1.45] text-zinc-400 line-clamp-1"
        >
          {{ description }}
        </p>
      </div>
    </div>
  </div>
</template>
