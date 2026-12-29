<script setup lang="ts">
import { computed, watch } from 'vue'
import { desktop, previews, refreshDesktop } from './channel'
import { collection } from './collection'
import { useDesktopFavorites } from './favorites'

const props = defineProps<{ query: string }>()
const emit = defineEmits<{ count: [amount: number] }>()
const { slugs } = useDesktopFavorites()
watch(
  () => !!slugs.value.length,
  (has) => {
    if (has) void refreshDesktop(true)
  },
  { immediate: true },
)
const index = computed(
  () =>
    new Map((desktop.value ? collection(desktop.value) : previews.value).map((w) => [w.slug, w])),
)
const items = computed(() =>
  slugs.value.flatMap((slug) => {
    const work = index.value.get(slug)
    return work && work.text.includes(props.query) ? [work] : []
  }),
)
const order = computed(() => items.value.map((item) => item.slug))
watch(items, (list) => emit('count', list.length), { immediate: true })
</script>
<template>
  <section v-if="items.length" aria-labelledby="desktop-saved-title">
    <h2 id="desktop-saved-title">Desktop</h2>
    <div class="saved-wide">
      <RouterLink
        v-for="work in items"
        :id="'saved-wide-' + work.slug"
        :key="work.slug"
        :to="{
          path: '/desktop',
          query: { view: work.slug },
          state: { desktopSaved: order },
        }"
      >
        <img :src="work.thumbnail" loading="lazy" alt="" />
        {{ work.title }}
      </RouterLink>
    </div>
  </section>
</template>
<style scoped>
section {
  margin-bottom: 32px;
}
h2 {
  font-size: var(--size-card);
  margin-bottom: 16px;
}
.saved-wide {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
  gap: 20px;
}
a {
  overflow-wrap: anywhere;
  font-size: var(--size-label);
}
img {
  display: block;
  width: 100%;
  aspect-ratio: 16/9;
  object-fit: contain;
  border-radius: 8px 22px;
  margin-bottom: 8px;
}
</style>
