<script setup lang="ts">
import { computed } from 'vue'
import { Heart } from '@lucide/vue'
import { savedSeries, saveSeries } from './state'
import type { Collection } from './catalog'

const props = defineProps<{ collection: Collection; label?: boolean }>()
const saved = computed(() => savedSeries.value.includes(props.collection.id))
</script>

<template>
  <button
    :class="label ? 'button' : 'round'"
    :aria-pressed="saved"
    :aria-label="
      (saved ? 'Remove collection from Saved, ' : 'Save collection, ') + collection.title
    "
    :title="saved ? 'Remove collection from Saved' : 'Save collection'"
    @click="saveSeries(collection.id)"
  >
    <Heart :fill="saved ? 'currentColor' : 'none'" />
    <template v-if="label">{{ saved ? 'Saved' : 'Save collection' }}</template>
  </button>
</template>

<style scoped>
[aria-pressed='true'] {
  color: var(--ink);
  border-color: var(--ink);
}
</style>
