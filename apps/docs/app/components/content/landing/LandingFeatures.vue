<template>
  <UPageSection
    :ui="{
      title: 'text-left',
      description: 'text-left',
      root: 'border-t border-default bg-default',
      container: 'py-16 sm:py-22 lg:py-26',
      features: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-0 border-t border-l border-default',
    }"
  >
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

    <template #features>
      <slot name="features" />
    </template>
  </UPageSection>
</template>
