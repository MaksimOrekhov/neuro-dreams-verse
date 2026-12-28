<script setup lang="ts">
import { track } from '../analytics/events'
import { Search, X } from '@lucide/vue'
import { ref } from 'vue'

defineProps<{ label: string }>()
const value = defineModel<string>({ required: true })
const input = ref<HTMLInputElement>()
function escape() {
  if (value.value) return clear()
  const trigger = document.querySelector<HTMLElement>('.search-nav')
  if (trigger) trigger.focus({ preventScroll: true })
  else input.value?.blur()
}
function clear() {
  value.value = ''
  input.value?.focus()
}
</script>

<template>
  <div class="field" role="search">
    <Search />
    <input
      ref="input"
      v-model="value"
      type="text"
      role="searchbox"
      inputmode="search"
      autocapitalize="none"
      data-act="search"
      :placeholder="label"
      :aria-label="label"
      enterkeyhint="search"
      @change="value.trim() && track({ event: 'search_used' })"
      @keydown.enter="input?.blur()"
      @keydown.esc.stop.prevent="escape"
    />
    <button v-if="value" class="plain" aria-label="Clear search" @click="clear"><X /></button>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  position: relative;
  align-items: center;
  width: min(410px, 45vw);
}
.field > svg {
  position: absolute;
  left: 15px;
  color: var(--faint);
  pointer-events: none;
}
.field input[role='searchbox'] {
  width: 100%;
  height: 46px;
  padding-inline: 46px;
  border-radius: var(--radius-button);
  background: var(--surface-control);
}
.field button {
  position: absolute;
  right: 2px;
  width: 44px;
}
.field input[role='searchbox']:focus-visible {
  border-color: var(--ink);
}
.field button:focus-visible {
  outline-offset: -3px;
  border-radius: var(--radius-button);
}
@media (max-width: 799px) {
  .field input[role='searchbox'] {
    height: 44px;
  }
}
@media (max-width: 740px) {
  .field {
    width: 100%;
  }
}
</style>
