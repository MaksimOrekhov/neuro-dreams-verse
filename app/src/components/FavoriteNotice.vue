<script setup lang="ts">
import { Heart, Undo2, X } from '@lucide/vue'
import {
  ToastProvider,
  ToastRoot,
  ToastTitle,
  ToastAction,
  ToastClose,
  ToastViewport,
} from 'reka-ui'
import { ref } from 'vue'

const open = ref(false)
const version = ref(0)
const name = ref('')
const saved = ref<boolean | null>(false)
let undo = () => {}
function announce(title: string, added: boolean | null, revert: () => void) {
  name.value = title
  saved.value = added
  undo = revert
  version.value++
  open.value = true
}
defineExpose({ announce })
</script>
<template>
  <ToastProvider :duration="5000">
    <ToastRoot :key="version" v-model:open="open" class="ndv-notice">
      <Heart :fill="saved ? 'currentColor' : 'none'" :size="18" />
      <ToastTitle>{{ name }} {{ saved === null ? '' : saved ? 'saved' : 'removed' }}</ToastTitle>
      <ToastAction alt-text="Undo favorite change" @click="undo()"
        ><Undo2 :size="15" />Undo</ToastAction
      >
      <ToastClose class="icon" aria-label="Dismiss notification"><X /></ToastClose>
    </ToastRoot>
    <Teleport to="body"
      ><ToastViewport class="ndv-notices" label="Favorites notifications"
    /></Teleport>
  </ToastProvider>
</template>
<style>
/* Reka forwards classes to nested elements without the parent scope attribute. */
.ndv-notices {
  position: fixed;
  z-index: 10;
  bottom: calc(78px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translateX(-50%);
  list-style: none;
  padding: 0;
  margin: 0;
  width: min(410px, calc(100% - 24px));
  pointer-events: none;
}
.ndv-notice {
  pointer-events: auto;
  list-style: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 5px 7px 16px;
  font-size: 14px;
  color: var(--text);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: #211d30f5;
  box-shadow: 0 12px 40px #0006;
  backdrop-filter: blur(16px);
}
.ndv-notice > svg {
  color: #ffabc8;
}
.ndv-notice button:first-of-type {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  color: var(--accent);
  min-height: 44px;
  font-weight: 650;
}
.ndv-notice[data-state='open'] {
  animation: ndv-notice-in var(--motion);
}
.ndv-notice[data-state='closed'] {
  animation: ndv-notice-in var(--fast) reverse;
}
.ndv-notice[data-swipe='move'] {
  transform: translateX(var(--reka-toast-swipe-move-x));
}
@keyframes ndv-notice-in {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
}
@media (min-width: 800px) {
  .ndv-notices {
    left: auto;
    right: 24px;
    bottom: 24px;
    transform: none;
  }
}
</style>
