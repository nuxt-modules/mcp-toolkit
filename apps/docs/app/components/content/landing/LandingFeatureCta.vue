<script setup lang="ts">
defineProps<{
  to?: string
  label?: string
  icon?: string
}>()
</script>

<template>
  <li class="flex flex-col justify-center gap-4 border-r border-b border-default bg-muted/40 p-5 h-full">
    <span class="text-base font-semibold text-highlighted">
      <slot
        name="title"
        mdc-unwrap="p"
      />
    </span>
    <div>
      <UButton
        :to="to"
        :label="label"
        trailing
        :icon="icon"
      />
    </div>
  </li>
</template>
