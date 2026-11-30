<script setup lang="ts">
import type { NuxtError } from '#app'
import { uiLocales } from '#build/docus/ui-locales.mjs'

// Docus' error.vue, with the navigation scoped to the version the route belongs to.
const props = defineProps<{
  error: NuxtError
}>()

const { t } = useDocusI18n()
const nuxtUiLocale = uiLocales.en!

useHead({
  htmlAttrs: {
    lang: nuxtUiLocale.code,
    dir: nuxtUiLocale.dir,
  },
})

const localizedError = computed(() => ({
  ...props.error,
  statusMessage: t('common.error.title'),
  message: t('common.error.description'),
}))

useSeoMeta({
  title: () => t('common.error.title'),
  description: () => t('common.error.description'),
})

const navigation = await useVersionNavigation()

provide('navigation', navigation)

const { subNavigationMode } = useSubNavigation(navigation)
</script>

<template>
  <UApp :locale="nuxtUiLocale">
    <div :class="{ 'docus-sub-header': subNavigationMode === 'header' }">
      <AppHeader />

      <UError :error="localizedError" />

      <LazyAppFooter hydrate-on-visible />
    </div>

    <ClientOnly>
      <AppSearch :navigation="navigation" />
    </ClientOnly>
  </UApp>
</template>

<style>
@media (min-width: 1024px) {
  .docus-sub-header {
    /* 64px base header + 48px sub-navigation bar */
    --ui-header-height: 112px;
  }
}
</style>
