<script setup lang="ts">
import { SearchX } from '@lucide/vue'
import { useGallery } from '../composables/gallery'
import { defaults } from '../filters'
import { without } from '../library'
import type { Wallpaper } from '../catalog'
import MoonCard from '../ui/MoonCard.vue'
import CatalogTools from './CatalogTools.vue'

defineProps<{ hideTools?: boolean; selecting?: boolean }>()
const picked = defineModel<number[]>('picked', { default: () => [] })
const { view, library, pool, visible, filter, criteria, collection, apply, open } = useGallery()

function pick(item: Wallpaper) {
  picked.value = picked.value.includes(item.id)
    ? without(picked.value, [item.id])
    : [...picked.value, item.id]
}
</script>

<template>
  <CatalogTools
    v-if="!hideTools"
    :pool="pool"
    :criteria="criteria"
    :tag="filter"
    :locked="!!collection"
    @apply="apply"
  />
  <TransitionGroup
    :key="view"
    tag="div"
    name="results"
    class="grid"
    :class="{ dense: library.dense }"
  >
    <MoonCard
      v-for="item in visible"
      :key="item.id"
      catalog
      :item="item"
      :saved="library.saved.includes(item.id)"
      :selecting="selecting"
      :checked="picked.includes(item.id)"
      @open="selecting ? pick(item) : open(item)"
      @toggle="library.toggle(item.id)"
      @request="library.request(item.id, 'WebP', item.size)"
    />
  </TransitionGroup>
  <div v-if="!visible.length" class="empty" role="status">
    <slot name="empty">
      <SearchX /> No matching wallpapers.
      <button class="primary" @click="apply(collection || 'All', defaults(), true)">
        Show all
      </button>
    </slot>
  </div>
</template>
