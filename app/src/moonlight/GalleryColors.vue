<script setup lang="ts">
import { Check } from '@lucide/vue'
import { colors } from './browse'

defineProps<{ options: string[]; counts: Record<string, number> }>()
const palette = defineModel<string[]>({ required: true })
function toggle(color: string) {
  palette.value = palette.value.includes(color)
    ? palette.value.filter((c) => c !== color)
    : [...palette.value, color]
}
</script>

<template>
  <div class="colors" role="group" aria-label="Colors">
    <button
      v-for="color in options"
      :key="color"
      :aria-pressed="palette.includes(color)"
      :aria-description="
        counts[color] === 1 ? '1 matching wallpaper' : (counts[color] ?? 0) + ' matching wallpapers'
      "
      @click="toggle(color)"
    >
      <span :style="{ background: colors[color] }"><Check v-if="palette.includes(color)" /></span
      >{{ color }}
      <small aria-hidden="true">{{ counts[color] ?? 0 }}</small>
    </button>
  </div>
</template>

<style scoped>
.colors {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px 8px;
}
button {
  display: flex;
  gap: 8px;
  align-items: center;
  text-align: left;
  min-height: 44px;
  font-size: 15px;
}
button:hover,
button[aria-pressed='true'] {
  color: var(--ink);
}
small {
  margin-left: auto;
  color: var(--faint);
  font-variant-numeric: tabular-nums;
}
span {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
  color: var(--base);
}
svg {
  width: 16px;
  height: 16px;
  stroke-width: 3;
}
</style>
