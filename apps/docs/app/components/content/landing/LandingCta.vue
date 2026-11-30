<script setup lang="ts">
interface CtaLink {
  label: string
  to: string
  icon?: string
  trailing?: boolean
  color?: 'primary' | 'neutral'
  variant?: 'solid' | 'outline' | 'ghost'
}

defineProps<{
  installCommand?: string
  links?: CtaLink[]
}>()
</script>

<template>
  <section class="border-t border-default bg-muted/15">
    <UContainer class="py-16 sm:py-22">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div class="lg:col-span-7 space-y-3">
          <span class="font-mono text-xs uppercase tracking-[0.1em] text-primary block">
            Get started
          </span>
          <h2 class="text-3xl sm:text-4xl font-normal tracking-tight text-highlighted text-balance">
            <ChromaText>
              <slot
                name="title"
                mdc-unwrap="p"
              />
            </ChromaText>
          </h2>
          <p class="text-base sm:text-lg text-muted max-w-xl text-pretty">
            <slot
              name="description"
              mdc-unwrap="p"
            />
          </p>
        </div>

        <div class="lg:col-span-5 flex flex-col items-start lg:items-end gap-3.5">
          <UInputCopy
            v-if="installCommand"
            :value="installCommand"
          />
          <div
            v-if="links?.length"
            class="flex flex-wrap items-center gap-2.5"
          >
            <UButton
              v-for="link in links"
              :key="link.label"
              :label="link.label"
              :to="link.to"
              :color="link.color || 'neutral'"
              :variant="link.variant || 'solid'"
              :trailing-icon="link.trailing ? link.icon : undefined"
              :leading-icon="!link.trailing ? link.icon : undefined"
              size="lg"
            />
          </div>
        </div>
      </div>
    </UContainer>
  </section>
</template>
