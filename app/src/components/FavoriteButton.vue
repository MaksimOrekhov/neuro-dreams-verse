<script setup lang="ts">
import { Heart } from '@lucide/vue'
defineProps<{ saved: boolean; name: string }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    class="icon glass favorite"
    :aria-pressed="saved"
    :aria-label="'Save ' + name"
    @click="$emit('toggle')"
  >
    <Heart :fill="saved ? 'currentColor' : 'none'" />
  </button>
</template>

<style scoped>
.favorite[aria-pressed='true'] {
  color: #ffabc8;
  background: #361932ba;
}
.favorite svg {
  transition:
    color var(--fast) ease,
    fill var(--fast) ease;
}
.favorite:focus-visible svg,
.favorite:hover svg {
  filter: drop-shadow(0 0 5px #ffabc84d);
}
.favorite:active svg {
  animation: pulse var(--motion);
}
@keyframes pulse {
  50% {
    transform: scale(0.84);
  }
}
</style>
