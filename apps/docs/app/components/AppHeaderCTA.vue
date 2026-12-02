<script setup lang="ts">
const route = useRoute()
</script>

<template>
  <div class="hidden md:block">
    <UButton
      v-if="route.path === '/'"
      :to="versionPath(DEFAULT_DOCS_VERSION, '/getting-started/installation')"
      label="Get Started"
      variant="ghost"
      trailing
      icon="i-lucide-arrow-right"
    />
  </div>
</template>
