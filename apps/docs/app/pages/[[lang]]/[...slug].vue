<script setup lang="ts">
import { kebabCase } from 'scule'
import type { ContentNavigationItem } from '@nuxt/content'
import { findPageHeadline } from '@nuxt/content/utils'

// Docus' docs page, made version-aware: the title, OG image, robots and edit link follow the version.
definePageMeta({
  layout: 'docs',
})

const route = useRoute()
const { t } = useDocusI18n()
const { isOpen } = useAssistant()
const appConfig = useAppConfig()
const navigation = inject<Ref<ContentNavigationItem[]>>('navigation')
const { version } = useDocsVersion()
const beta = DOCS_VERSIONS.find(v => v.prerelease)
const notice = computed(() => {
  if (version.value.prerelease) {
    return { beta: true, label: 'Beta', text: 'APIs may change', more: ' before the stable release', link: `${DEFAULT_DOCS_VERSION.label} docs`, to: `/${DEFAULT_DOCS_VERSION.slug}` }
  }
  if (beta) {
    return { beta: false, label: 'New', text: `${beta.label} is in beta`, more: `, ${version.value.label} stays stable`, link: `Try ${beta.label}`, to: `/${beta.slug}` }
  }
  if (version.value.slug !== DEFAULT_DOCS_VERSION.slug) {
    return { beta: false, label: 'Older version', text: `You are reading the ${version.value.label} docs`, more: `, and ${DEFAULT_DOCS_VERSION.label} is the current release`, link: `${DEFAULT_DOCS_VERSION.label} docs`, to: `/${DEFAULT_DOCS_VERSION.slug}` }
  }
  return undefined
})

const [{ data: page }, { data: surround }] = await Promise.all([
  useAsyncData(kebabCase(route.path), () => queryCollection(version.value.collection).path(route.path).first()),
  useAsyncData(`${kebabCase(route.path)}-surround`, () => queryCollectionItemSurroundings(version.value.collection, route.path, {
    fields: ['description'],
  })),
])

if (!page.value) {
  throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
}

const title = page.value.seo?.title || page.value.title
const description = page.value.seo?.description || page.value.description

const headline = ref(findPageHeadline(navigation?.value, page.value?.path))
const breadcrumbs = computed(() => findPageBreadcrumbs(navigation?.value, page.value?.path || ''))

useSeo({
  title,
  description,
  type: 'article',
  modifiedAt: (page.value as unknown as Record<string, unknown>).modifiedAt as string | undefined,
  breadcrumbs,
})
// Titles such as "Install Nuxt MCP Toolkit" already name the product; only add the version to those.
useSeoMeta({
  titleTemplate: title.includes(appConfig.seo.title)
    ? `%s (${version.value.label})`
    : `%s - ${appConfig.seo.title} ${version.value.label}`,
})
watch(() => navigation?.value, () => {
  headline.value = findPageHeadline(navigation?.value, page.value?.path) || headline.value
})

defineOgImage('Docs.takumi', {
  headline: headline.value,
  title,
  description,
  version: version.value.label,
  beta: version.value.prerelease,
})

const github = computed(() => appConfig.github ? appConfig.github : null)

const editLink = computed(() => {
  if (!github.value) {
    return
  }

  return [
    github.value.url,
    'edit',
    version.value.branch,
    github.value.rootDir,
    'content',
    `${page.value?.stem.slice(version.value.slug.length + 1)}.${page.value?.extension}`,
  ].filter(Boolean).join('/')
})
</script>

<template>
  <UPage
    v-if="page"
    :ui="isOpen ? { center: 'lg:col-span-10' } : undefined"
  >
    <UPageHeader
      :title="page.title"
      :description="page.description"
      :headline="headline"
      :ui="{
        wrapper: 'flex-row items-center flex-wrap justify-between',
      }"
    >
      <template #links>
        <UButton
          v-for="(link, index) in page.links"
          :key="index"
          size="sm"
          v-bind="link"
        />

        <LazyDocsPageHeaderLinks hydrate-on-idle />
      </template>
    </UPageHeader>

    <NuxtLink
      v-if="notice"
      :to="notice.to"
      class="group mt-6 flex w-fit max-w-full items-center gap-2.5 rounded-full border border-default bg-elevated/40 py-1 ps-1 pe-3 text-sm leading-5 transition-colors hover:border-accented hover:bg-elevated"
    >
      <span
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 text-xs font-medium leading-5 ring ring-inset"
        :class="notice.beta ? 'bg-warning/10 text-warning ring-warning/25' : 'bg-primary/10 text-primary ring-primary/25'"
      >
        <span class="size-1.5 rounded-full bg-current" />
        {{ notice.label }}
      </span>
      <span class="min-w-0 truncate text-muted">{{ notice.text }}<span class="max-sm:hidden">{{ notice.more }}</span></span>
      <span class="inline-flex shrink-0 items-center gap-1 font-medium text-highlighted">
        {{ notice.link }}
        <UIcon
          name="i-lucide-arrow-right"
          class="size-3.5 transition-transform group-hover:translate-x-0.5"
        />
      </span>
    </NuxtLink>

    <UPageBody>
      <ContentRenderer
        v-if="page"
        :value="page"
      />

      <USeparator v-if="github">
        <div
          class="flex items-center gap-2 text-sm text-muted"
        >
          <UButton
            variant="link"
            color="neutral"
            :to="editLink"
            target="_blank"
            icon="i-lucide-pen"
            :ui="{ leadingIcon: 'size-4' }"
          >
            {{ t('docs.edit') }}
          </UButton>
          <template v-if="github?.url">
            <span>{{ t('common.or') }}</span>
            <UButton
              variant="link"
              color="neutral"
              :to="`${github.url}/issues/new/choose`"
              target="_blank"
              icon="i-lucide-alert-circle"
              :ui="{ leadingIcon: 'size-4' }"
            >
              {{ t('docs.report') }}
            </UButton>
          </template>
        </div>
      </USeparator>
      <LazyUContentSurround
        :surround="surround"
        hydrate-on-visible
      />
    </UPageBody>

    <template
      v-if="!isOpen"
      #right
    >
      <DocsAsideRight
        :page="page"
      />
    </template>
  </UPage>
</template>
