<script setup lang="ts">
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectViewport,
  SelectPortal,
  SelectItem,
  SelectItemText,
  SelectItemIndicator,
} from 'reka-ui'
import { ChevronDown, Check } from '@lucide/vue'
defineProps<{ label: string; options: readonly string[] }>()
const value = defineModel<string>({ required: true })
</script>
<template>
  <SelectRoot v-model="value">
    <SelectTrigger :aria-label="label" class="choice"
      ><SelectValue /><ChevronDown :size="17"
    /></SelectTrigger>
    <SelectPortal>
      <SelectContent class="moon-pop" position="popper" :side-offset="6">
        <SelectViewport>
          <SelectItem v-for="item in options" :key="item" class="moon-option" :value="item">
            <SelectItemText>{{ item }}</SelectItemText>
            <SelectItemIndicator><Check :size="15" /></SelectItemIndicator>
          </SelectItem>
        </SelectViewport>
      </SelectContent>
    </SelectPortal>
  </SelectRoot>
</template>
<style>
.choice,
.moon-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 22px;
  font-size: 14px;
}
.choice {
  padding: 0 16px;
  min-height: 46px;
  min-width: 166px;
  background: var(--surface);
  border-radius: 14px;
  border: 1px solid var(--line);
}
.choice[data-state='open'] {
  border-color: var(--accent);
}
.moon-pop {
  z-index: 40;
  background: var(--raised);
  border-radius: 16px;
  border: 1px solid var(--line);
  box-shadow: 0 14px 40px #0008;
  padding: 6px;
  min-width: max(166px, var(--reka-select-trigger-width, 0px));
}
.moon-option {
  min-height: 42px;
  padding: 0 12px;
  border-radius: 10px;
  cursor: pointer;
}
.moon-option[data-highlighted] {
  background: #cfb8ff16;
  color: var(--accent);
  outline: none;
}
</style>
