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
  title: formatOgTitle(title),
  description: formatOgDescription(title, description),
  version: version.value.prerelease ? `${version.value.label} beta` : version.value.label,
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

    <UAlert
      v-if="version.prerelease"
      icon="i-lucide-flask-conical"
      color="warning"
      variant="subtle"
      class="mt-6"
      :ui="{ title: 'font-normal' }"
    >
      <template #title>
        <span class="font-medium">{{ version.label }} is in beta.</span>
        APIs may still change before the stable release.
        <ULink
          :to="`/${DEFAULT_DOCS_VERSION.slug}`"
          class="font-medium underline underline-offset-3 decoration-1"
        >Read the stable {{ DEFAULT_DOCS_VERSION.label }} docs</ULink>
      </template>
    </UAlert>
    <UAlert
      v-else-if="beta"
      icon="i-lucide-sparkles"
      color="neutral"
      variant="subtle"
      class="mt-6"
      :ui="{ title: 'font-normal' }"
    >
      <template #title>
        <span class="font-medium">{{ beta.label }} beta is available.</span>
        {{ version.label }} stays the stable release while {{ beta.label }} may still change.
        <ULink
          :to="`/${beta.slug}`"
          class="font-medium underline underline-offset-3 decoration-1"
        >Try the {{ beta.label }} beta</ULink>
      </template>
    </UAlert>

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
