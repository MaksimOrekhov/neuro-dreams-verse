<script setup lang="ts">
import { Heart } from '@lucide/vue'
import { computed } from 'vue'
import type { Work } from './catalog'
import { saved, save } from './state'
defineOptions({ name: 'SaveArtwork' })
const props = defineProps<{ work: Work; label?: boolean }>()
const on = computed(() => saved.value.includes(props.work.id))
</script>
<template>
  <button
    :data-save="work.id"
    data-act="save"
    class="heart"
    :class="label ? 'button' : 'round'"
    :aria-pressed="on"
    :aria-label="(on ? 'Remove from Saved: ' : 'Save ') + work.title"
    :title="on ? 'Remove from Saved' : 'Save'"
    @click="save(work.id)"
  >
    <Heart :fill="on ? 'currentColor' : 'none'" /><template v-if="label">{{
      on ? 'Saved' : 'Save'
    }}</template>
  </button>
</template>
