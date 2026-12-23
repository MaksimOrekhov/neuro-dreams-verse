<script setup lang="ts">
import { Grid2X2, Grid3X3 } from '@lucide/vue'
import { useLibraryStore } from '../stores/library'

defineProps<{ title: string; count: number; grid?: boolean; secondary?: boolean }>()
const library = useLibraryStore()
</script>

<template>
  <div class="heading">
    <component :is="secondary ? 'h2' : 'h1'" id="heading">{{ title }}</component>
    <span :key="count" role="status" aria-live="polite" class="count">{{ count }}</span>
    <div class="rule"></div>
    <button
      v-if="grid"
      class="icon"
      aria-label="Compact grid"
      :aria-pressed="library.dense"
      @click="library.dense = !library.dense"
    >
      <Grid2X2 v-if="library.dense" /><Grid3X3 v-else />
    </button>
  </div>
</template>
