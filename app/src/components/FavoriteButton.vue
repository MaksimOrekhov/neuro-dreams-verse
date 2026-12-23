<script setup lang="ts">
import { Heart } from '@lucide/vue'
defineProps<{ saved: boolean, name: string }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button class="icon glass favorite" :aria-pressed="saved" :aria-label="'Save ' + name" @click="$emit('toggle')">
    <Heart :fill="saved ? 'currentColor' : 'none'" />
  </button>
</template>

<style scoped>
.favorite[aria-pressed=true] { color:#ffabc8; background:#361932ba }
.favorite[aria-pressed=true] svg { animation:pulse 360ms ease }
@keyframes pulse { 50% { transform:scale(1.24) } }
</style>
