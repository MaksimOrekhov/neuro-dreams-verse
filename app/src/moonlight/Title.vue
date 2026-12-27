<script setup lang="ts">
import { computed } from 'vue'
defineOptions({ name: 'ArtworkTitle' })
const props = defineProps<{ text: string }>()
const title = computed(() => props.text.replace(/ · \d+$/, ''))
const parts = computed(() => title.value.split(' '))
const suffix = computed(() => props.text.slice(title.value.length).replaceAll(' ', '\u00a0'))
</script>
<template>
  <span v-if="parts.length === 1 || title.length > 36">{{ title }}{{ suffix }}</span
  ><template v-else
    >{{ parts.slice(0, -1).join(' ') }}
    <span
      ><em>{{ parts.at(-1) }}</em
      >{{ suffix }}</span
    ></template
  >
</template>
