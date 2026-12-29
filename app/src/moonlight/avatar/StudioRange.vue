<script setup lang="ts">
import type { History } from './model'
const props = defineProps<{
  label: string
  value: number
  history: History
  min?: number
  max?: number
}>()
const emit = defineEmits<{ adjust: [value: number] }>()
function change(e: Event) {
  props.history.begin()
  emit('adjust', (e.target as HTMLInputElement).valueAsNumber)
}
</script>
<template>
  <label class="bar"
    ><span v-if="label !== 'Zoom'">{{ label }}</span>
    <input
      type="range"
      :aria-label="label"
      :aria-valuetext="value + ' percent'"
      :min="min ?? 0"
      :max="max ?? 100"
      :value="value"
      :style="{ '--pos': (100 * (value - (min ?? 0))) / ((max ?? 100) - (min ?? 0)) + '%' }"
      @input="change"
      @change="history.end()"
      @blur="history.end()"
      @pointercancel="history.end()"
    />
    <span>{{ value }}%</span></label
  >
</template>
<style scoped>
.bar {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-height: 44px;
}
.bar > span:first-child {
  width: 30%;
  font-weight: 580;
}
.bar > span:last-child {
  font-size: 0.92em;
  min-width: 4ch;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
input {
  appearance: none;
  flex: 1;
  margin: 0;
  min-width: 44px;
  height: 44px;
  cursor: pointer;
  background: linear-gradient(to right, var(--ink) var(--pos), #ffffff4d var(--pos)) center/100% 4px
    no-repeat;
  border-radius: 4px;
  outline-offset: 0;
}
input::-webkit-slider-thumb {
  appearance: none;
  width: 18px;
  height: 18px;
  background: var(--ink);
  border-radius: 50%;
  box-shadow: 0 1px 5px #0006;
}
input::-moz-range-thumb {
  width: 18px;
  height: 18px;
  background: var(--ink);
  border-radius: 50%;
  border: 0;
}
@media (max-width: 950px) {
  .bar {
    gap: 8px;
  }
}
@media (max-width: 369px), (max-height: 550px) {
  .bar {
    gap: 6px;
    font-size: 13px;
  }
}
@media (forced-colors: active) {
  input {
    appearance: auto;
  }
}
</style>
