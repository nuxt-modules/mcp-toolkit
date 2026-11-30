import type { ContentNavigationItem } from '@nuxt/content'

export function useDocsVersion() {
  const route = useRoute()
  const version = computed(() => getDocsVersion(route.path) ?? DEFAULT_DOCS_VERSION)
  return { version }
}

/** The navigation tree of the version the route belongs to, without its `/<version>` level. */
export async function useVersionNavigation() {
  const { version } = useDocsVersion()
  const { data: tree } = await useAsyncData(
    () => `navigation_${version.value.collection}`,
    () => queryCollectionNavigation(version.value.collection),
  )
  return computed<ContentNavigationItem[]>(() =>
    tree.value?.find(item => item.path === `/${version.value.slug}`)?.children ?? [])
}
