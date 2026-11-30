<script setup lang="ts">
defineProps<{
  icon?: string
  title?: string
  description?: string
  to?: string
}>()
</script>

<template>
  <li class="relative border-r border-b border-default bg-default hover:bg-muted/30 transition-colors duration-200 motion-reduce:transition-none">
    <NuxtLink
      v-if="to"
      :to="to"
      class="group flex h-full flex-col gap-2.5 p-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="inline-flex size-8 items-center justify-center border border-default bg-muted/30 group-hover:border-primary/50 group-hover:bg-primary/10 transition-all duration-200 motion-reduce:transition-none">
          <UIcon
            v-if="icon"
            :name="icon"
            class="size-4 text-primary shrink-0 transition-transform duration-200 group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
        </span>
        <UIcon
          name="i-lucide-arrow-up-right"
          class="size-4 text-dimmed opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-focus-visible:opacity-100 transition-all duration-200 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0 motion-reduce:group-hover:translate-y-0"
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
      <span class="inline-flex size-8 items-center justify-center border border-default bg-muted/30">
        <UIcon
          v-if="icon"
          :name="icon"
          class="size-4 text-primary shrink-0"
        />
      </span>
      <h3 class="text-sm font-semibold text-highlighted">
        {{ title }}
      </h3>
      <p class="text-sm text-muted leading-relaxed">
        {{ description }}
      </p>
    </div>
  </li>
</template>
