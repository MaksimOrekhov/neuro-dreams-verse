<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { ArrowLeft, Palette } from '@lucide/vue'
import StudioRange from './StudioRange.vue'
import type { Scene } from './scene'
import type { Style } from './frames'

const props = defineProps<{ scene: Scene }>()
defineEmits<{ back: [] }>()
const backButton = ref<HTMLButtonElement>()
const style = computed(() => props.scene.history.current.style)
const colors = computed(
  () =>
    [
      [null, 'Auto'],
      [props.scene.palette[0], 'Pearl'],
      ['#ffdaa0', 'Gold'],
      ['#edb5ef', 'Lilac'],
    ] as const,
)
const fields = { thickness: 'Thickness', glow: 'Glow', opacity: 'Opacity' } as const
function update(values: Partial<Style>) {
  const h = props.scene.history
  h.update({ ...h.current, style: { ...style.value, ...values } })
}
function custom(event: Event) {
  props.scene.history.begin()
  update({ color: (event.target as HTMLInputElement).value })
}
onMounted(() => backButton.value?.focus({ preventScroll: true }))
</script>
<template>
  <div class="adjust">
    <div class="spread">
      <button ref="backButton" class="plain" aria-label="All frames" @click="$emit('back')">
        <ArrowLeft /><span>All frames</span>
      </button>
      <strong>{{ style.frame }}</strong>
    </div>
    <div class="colors" role="group" aria-label="Frame color">
      <strong>Color</strong>
      <button
        v-for="[value, label] in colors"
        :key="label"
        :title="label"
        :aria-label="label"
        :aria-pressed="style.color === value"
        :style="{ '--tone': value ?? undefined }"
        @click="update({ color: value })"
      >
        <Palette v-if="!value" />
      </button>
      <label title="Custom color"
        ><input
          type="color"
          aria-label="Custom color"
          :value="style.color || scene.palette[0]"
          @input="custom"
          @change="scene.history.end()"
          @blur="scene.history.end()"
      /></label>
    </div>
    <StudioRange
      v-for="(label, key) in fields"
      :key="key"
      :label="label"
      :value="style[key]"
      :history="scene.history"
      @adjust="update({ [key]: $event })"
    />
  </div>
</template>
<style scoped>
.adjust {
  display: grid;
  gap: clamp(12px, 3dvh, 34px);
}
.plain {
  color: var(--ink);
}
.colors {
  display: flex;
  align-items: center;
  gap: clamp(0px, 1vw, 10px);
}
.colors strong {
  margin-right: auto;
}
.colors button,
.colors label {
  width: 44px;
  height: 44px;
  position: relative;
  display: grid;
  place-items: center;
  border-radius: 50%;
  flex: none;
}
.colors button:before,
.colors label:before {
  content: '';
  background: var(--tone, transparent);
  border-radius: 50%;
  width: 28px;
  height: 28px;
  border: 1px solid #fafafa59;
}
.colors svg {
  position: absolute;
  width: 16px;
}
.colors button[aria-pressed='true'] {
  box-shadow: inset 0 0 0 2px var(--ink);
}
.colors label:before {
  background: conic-gradient(#faa, #ffe798, #89ffd8, #93afff, #ee91ff, #faa);
}
input {
  position: absolute;
  width: 44px;
  height: 44px;
  opacity: 0;
  cursor: pointer;
}
.colors label:focus-within {
  outline: 2px solid var(--ink);
}
@media (max-width: 950px) {
  .adjust {
    gap: 0;
  }
  .colors {
    gap: 0;
    justify-content: space-between;
    font-size: 14px;
  }
}
@media (max-width: 950px) and (max-height: 760px) {
  .adjust {
    grid-template-columns: 1fr auto;
  }
  .adjust :deep(.bar) {
    grid-column: 1/-1;
  }
  .colors strong,
  .spread strong,
  .plain span {
    display: none;
  }
}
</style>
