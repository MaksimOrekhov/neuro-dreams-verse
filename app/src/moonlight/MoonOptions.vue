<script setup lang="ts">
import { Check } from '@lucide/vue'
import type { MoonOption } from './moonOptions'

defineProps<{
  id: string
  groups: { name: string; items: MoonOption[] }[]
  label: string
  selected: string[]
  active?: string
  activeId?: string
  multiple: boolean
}>()
defineEmits<{ choose: [value: string] }>()
</script>

<template>
  <div
    :id="id + '-list'"
    class="moon-list"
    role="listbox"
    :aria-label="label"
    :aria-multiselectable="multiple || undefined"
    :aria-activedescendant="activeId"
  >
    <div
      v-for="group in groups"
      :key="group.name"
      :role="group.name ? 'group' : 'presentation'"
      :aria-label="group.name || undefined"
    >
      <div v-if="group.name" class="moon-group" aria-hidden="true">{{ group.name }}</div>
      <div
        v-for="item in group.items"
        :id="id + '-option-' + encodeURIComponent(item.value)"
        :key="item.value"
        role="option"
        :data-value="item.value"
        :aria-selected="selected.includes(item.value)"
        :aria-disabled="item.disabled || undefined"
        :aria-description="item.description"
        :data-active="item.value === active || undefined"
        @mousedown.prevent
        @click="!item.disabled && $emit('choose', item.value)"
      >
        <span v-if="item.color" class="moon-swatch" :style="{ backgroundColor: item.color }" />
        <span
          >{{ item.label }}<small v-if="item.detail">{{ item.detail }}</small></span
        >
        <Check v-if="selected.includes(item.value)" aria-hidden="true" />
      </div>
    </div>
    <div v-if="!groups.length" class="moon-empty" role="option" aria-disabled="true">
      No matches. Try a different search.
    </div>
  </div>
</template>

<style scoped>
.moon-list {
  position: relative;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-color: color-mix(in srgb, var(--ink) 45%, transparent) transparent;
  scrollbar-width: thin;
  outline: none;
  font: 520 15px/1.35 var(--type-interface);
  flex: 1 1 auto;
}
.moon-group {
  padding: 14px 12px 6px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 690;
}
[role='option'] {
  display: flex;
  gap: 12px;
  align-items: center;
  min-height: var(--target);
  padding: 9px 12px;
  border-radius: var(--radius-input);
  overflow-wrap: anywhere;
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  transition: background-color 0.12s;
}
[role='option'][aria-selected='true'] {
  color: var(--ink);
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  font-weight: 640;
}
[role='option'][aria-disabled='true'] {
  color: var(--faint);
  cursor: default;
}
.moon-popup:has(input:focus-visible) [data-active] {
  background: color-mix(in srgb, var(--ink) 16%, transparent);
}
.moon-list:focus-visible [data-active] {
  outline: 2px solid var(--ink);
  outline-offset: -2px;
}
@media (hover: hover) {
  [role='option']:not([aria-disabled]):hover {
    background: color-mix(in srgb, var(--ink) 17%, transparent);
  }
}
small {
  display: block;
  margin-top: 3px;
  font-size: 13px;
  color: var(--faint);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
.moon-swatch {
  width: 18px;
  height: 18px;
  flex: none;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
}
svg {
  margin-left: auto;
  width: 18px;
  height: 18px;
  stroke-width: 2.2;
}
</style>
