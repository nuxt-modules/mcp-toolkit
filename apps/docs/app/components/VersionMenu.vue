<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'

const route = useRoute()
const { version } = useDocsVersion()

const { data: distTags } = await useAsyncData('dist-tags', () =>
  $fetch<Record<string, string>>('https://registry.npmjs.org/-/package/@nuxtjs/mcp-toolkit/dist-tags'), {
  default: (): Record<string, string> => ({}),
})

// Keep the reader on the same page, or where its redirect sends them when the other version moved it;
// a page the other version does not have opens its introduction instead.
async function switchTo(target: DocsVersion) {
  const current = getDocsVersion(route.path)
  const path = current ? versionPath(target, route.path.slice(current.slug.length + 1)) : `/${target.slug}`
  const [exists, { redirect }] = await Promise.all([
    queryCollection(target.collection).path(path).select('path').first(),
    getRouteRules({ path }),
  ])
  await navigateTo(exists || redirect ? path : `/${target.slug}`)
}

const items = computed<DropdownMenuItem[]>(() => DOCS_VERSIONS.map(v => ({
  label: v.prerelease ? `${v.label} (beta)` : v.label,
  description: distTags.value[v.distTag] ? `${distTags.value[v.distTag]} on npm` : `@${v.distTag} on npm`,
  type: 'checkbox' as const,
  checked: v.slug === version.value.slug,
  onSelect: () => v.slug !== version.value.slug && switchTo(v),
})))
</script>

<template>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'start' }"
  >
    <UButton
      color="neutral"
      variant="subtle"
      size="xs"
      trailing-icon="i-lucide-chevron-down"
      aria-label="Documentation version"
    >
      {{ version.label }}
      <!-- The smallest phones keep the header on one line; the page's beta alert still says it. -->
      <span
        v-if="version.prerelease"
        class="max-[379px]:hidden"
      >(beta)</span>
    </UButton>
  </UDropdownMenu>
</template>
