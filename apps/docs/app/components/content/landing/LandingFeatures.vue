<template>
  <UPageSection
    :ui="{
      title: 'text-left',
      description: 'text-left',
      root: 'border-t border-default bg-default',
      container: 'py-16 sm:py-22 lg:py-26',
    }"
  >
    <template #headline>
      <span class="font-mono text-xs uppercase tracking-[0.1em] text-primary">
        05 / Full MCP surface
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

    <ul class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-0 border-t border-l border-default">
      <slot name="features" />
    </ul>
  </UPageSection>
</template>
