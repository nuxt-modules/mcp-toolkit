<script setup lang="ts">
const appConfig = useAppConfig()
const site = useSiteConfig()

const ariaLabel = appConfig.header?.title || site.name
</script>

<template>
  <div class="flex items-center gap-3">
    <NuxtLink
      to="/"
      :aria-label="ariaLabel"
    >
      <AppHeaderLogo class="h-6 w-auto shrink-0" />
    </NuxtLink>
    <VersionMenu />
  </div>
</template>
