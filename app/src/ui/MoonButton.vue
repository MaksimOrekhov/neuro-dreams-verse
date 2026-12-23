<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'
defineProps<{
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger'
  busy?: boolean
  disabled?: boolean
}>()
</script>
<template>
  <button
    type="button"
    class="moon-button"
    :class="variant || 'primary'"
    :disabled="disabled || busy"
    :aria-busy="!!busy"
  >
    <LoaderCircle v-if="busy" class="spin" :size="17" /><slot />
  </button>
</template>
<style scoped>
.moon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 0 20px;
  min-height: 46px;
  font-weight: 600;
  font-size: 14px;
  border-radius: var(--pill);
  transition:
    background var(--motion),
    box-shadow var(--motion);
}
.secondary,
.danger {
  background: var(--raised);
  border: 1px solid var(--line);
}
.quiet {
  color: var(--accent);
}
.danger {
  color: var(--danger);
  background: #ff9daf0c;
}
.moon-button:not(.primary):enabled:hover {
  background: #ffffff17;
}
.moon-button:disabled {
  opacity: 0.46;
  cursor: not-allowed;
  box-shadow: none;
}
.moon-button[aria-busy='true'] {
  cursor: progress;
  opacity: 1;
}
.moon-button:enabled:active {
  filter: brightness(0.8);
}
.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
