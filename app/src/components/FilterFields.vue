<script setup lang="ts">
import { computed } from 'vue'
import type { Wallpaper } from '../catalog'
import { Check } from '@lucide/vue'
import { colors, lighting, hair, type Criteria, type Color } from '../filters'
const props = defineProps<{ pool: Wallpaper[] }>()
const counts = computed(() => {
  const matches = new Map<Color, number>()
  for (const item of props.pool)
    for (const color of item.palette) matches.set(color, (matches.get(color) ?? 0) + 1)
  return matches
})
const value = defineModel<Criteria>({ required: true })
function toggle(color: Color) {
  const palette = value.value.palette
  value.value = {
    ...value.value,
    palette: palette.includes(color) ? palette.filter((c) => c !== color) : [...palette, color],
  }
}
const groups = { light: lighting, hair }
</script>
<template>
  <div class="fields">
    <fieldset>
      <legend>Palette <small>Match any</small></legend>
      <button
        v-for="(hex, color) in colors"
        :key="color"
        :aria-pressed="value.palette.includes(color)"
        :aria-description="
          counts.get(color) === 1
            ? '1 matching wallpaper'
            : (counts.get(color) ?? 0) + ' matching wallpapers'
        "
        @click="toggle(color)"
      >
        <span class="swatch" :style="{ background: hex }"
          ><Check v-if="value.palette.includes(color)" :size="13" /></span
        ><span>{{ color }}</span> <small aria-hidden="true">{{ counts.get(color) ?? 0 }}</small>
      </button>
    </fieldset>
    <fieldset v-for="(options, key) in groups" :key="key">
      <legend>{{ key === 'light' ? 'Lighting' : 'Hair color' }}</legend>
      <button
        v-for="item in options"
        :key="item"
        :aria-pressed="value[key] === item"
        @click="value = { ...value, [key]: value[key] === item ? '' : item }"
      >
        {{ item }}
      </button>
    </fieldset>
  </div>
</template>
<style scoped>
.fields {
  display: grid;
  gap: 16px;
}
fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
legend {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 8px;
  padding: 0;
}
small {
  margin-left: 6px;
  color: var(--muted);
  font-weight: 400;
}
button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 12px;
  border-radius: var(--pill);
  margin: 0 6px 6px 0;
  border: 1px solid var(--line);
  font-size: 13px;
  color: var(--muted);
  transition: background var(--fast);
}
.swatch {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  color: #0c0914;
}
button small {
  margin: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
button:hover {
  color: white;
}
button[aria-pressed='true'] {
  border-color: #cfb8ff88;
  background: #b58dff1a;
  color: var(--text);
}
@media (min-width: 1000px) {
  .fields {
    grid-template-columns: 1fr 1.4fr;
  }
  .fields fieldset:first-child {
    grid-column: 1/-1;
  }
}
</style>
