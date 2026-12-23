<script setup lang="ts">
import { computed, useId } from 'vue'
const props = defineProps<{
  label: string
  placeholder?: string
  disabled?: boolean
  error?: string
  hint?: string
}>()
const text = defineModel<string>()
const id = useId()
const message = computed(() => props.error || props.hint)
</script>
<template>
  <label class="field"
    >{{ label }}
    <input
      v-model="text"
      :disabled="disabled"
      :placeholder="placeholder"
      :aria-invalid="!!error"
      :aria-describedby="message ? id : undefined"
    />
    <span v-if="message" :id="id">{{ message }}</span>
  </label>
</template>
<style scoped>
.field {
  display: grid;
  gap: 7px;
  font-size: 13px;
  width: 100%;
  min-width: 0;
}
input {
  width: 100%;
  padding: 0 14px;
  min-height: 46px;
  color: var(--text);
  background: var(--canvas);
  border-radius: 12px;
  border: 1px solid var(--line);
  font-size: 16px;
  transition: border-color var(--motion);
}
input:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 4px #ac85ff14;
  outline: none;
}
span {
  color: var(--muted);
}
input:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}
input[aria-invalid='true'] {
  border-color: var(--danger);
}
input[aria-invalid='true'] + span {
  color: var(--danger);
}
</style>
