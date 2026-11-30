<script setup lang="ts">
defineProps<{
  icon?: string
  title?: string
  description?: string
  to?: string
}>()
</script>

<template>
  <li class="border-r border-b border-default bg-default hover:bg-muted/35 transition-colors motion-reduce:transition-none">
    <NuxtLink
      v-if="to"
      :to="to"
      class="group flex h-full flex-col gap-2.5 p-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    >
      <div class="flex items-center justify-between gap-2">
        <UIcon
          v-if="icon"
          :name="icon"
          class="size-5 text-primary shrink-0"
        />
        <UIcon
          name="i-lucide-arrow-up-right"
          class="size-4 text-dimmed opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity motion-reduce:transition-none"
        />
      </div>
      <h3 class="text-sm font-semibold text-highlighted">
        {{ title }}
      </h3>
      <p class="text-sm text-muted leading-relaxed">
        {{ description }}
      </p>
    </NuxtLink>
    <div
      v-else
      class="flex h-full flex-col gap-2.5 p-5"
    >
      <UIcon
        v-if="icon"
        :name="icon"
        class="size-5 text-primary shrink-0"
      />
      <h3 class="text-sm font-semibold text-highlighted">
        {{ title }}
      </h3>
      <p class="text-sm text-muted leading-relaxed">
        {{ description }}
      </p>
    </div>
  </li>
</template>
