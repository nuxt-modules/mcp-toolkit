<script setup lang="ts">
import type { ContentNavigationItem } from '@nuxt/content'

// Docus' AppSearch, limited to the pages of the version being read.
defineProps<{
  navigation?: ContentNavigationItem[]
}>()

const { forced: forcedColorMode } = useDocusColorMode()
const { version } = useDocsVersion()

const { data: files } = useLazyAsyncData(() => `search_${version.value.collection}`, () => queryCollectionSearchSections(version.value.collection), {
  server: false,
})
</script>

<template>
  <LazyUContentSearch
    :files="files"
    :navigation="navigation"
    :color-mode="!forcedColorMode"
  />
</template>
