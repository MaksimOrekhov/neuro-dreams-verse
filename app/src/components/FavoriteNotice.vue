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
import { ref, watch } from 'vue'
import { useLibraryStore } from '../stores/library'
import { useEventListener } from '@vueuse/core'

const props = defineProps<{ dialog?: HTMLDialogElement; landing?: boolean }>()
const library = useLibraryStore()
const warning = ref<HTMLElement>()
const warningBottom = ref(0)
const below = ref(false)
function position() {
  if (!props.landing || !open.value || props.dialog) return
  warningBottom.value = warning.value?.getBoundingClientRect().bottom ?? 0
  const action = document.querySelector('.landing .primary')
  below.value =
    !!action && action.getBoundingClientRect().top < Math.max(152, warningBottom.value + 90)
}
useEventListener('scroll', position, { passive: true })
useEventListener('resize', position)
watch([() => props.dialog, warning], position, { flush: 'post' })

const open = ref(false)
const version = ref(0)
const name = ref('')
const saved = ref<boolean | null>(false)
watch(
  () => library.notice,
  (notice) => {
    if (!notice) return
    name.value = notice.title
    saved.value = notice.added
    version.value++
    open.value = true
    position()
  },
)
</script>
<template>
  <p v-if="library.temporary || library.recovered" ref="warning" class="storage-note" role="status">
    {{
      library.temporary
        ? 'Storage unavailable or incompatible. Changes are temporary and will be lost on reload.'
        : 'Library repaired. Original data is backed up in this browser.'
    }}
  </p>
  <Teleport :to="dialog ?? 'body'">
    <ToastProvider :duration="5000">
      <ToastRoot :key="version" v-model:open="open" class="ndv-notice">
        <Heart :fill="saved ? 'currentColor' : 'none'" :size="18" />
        <ToastTitle class="notice-title"
          ><span :class="{ 'notice-name': saved !== null }">{{ name }}</span>
          {{ saved === null ? '' : saved ? 'saved' : 'removed'
          }}<span v-if="library.temporary"> · Temporary storage</span></ToastTitle
        >
        <ToastAction alt-text="Undo favorite change" @click="library.undo()"
          ><Undo2 :size="15" />Undo</ToastAction
        >
        <ToastClose class="icon" aria-label="Dismiss notification"><X /></ToastClose>
      </ToastRoot>
      <ToastViewport
        class="ndv-notices"
        :class="{ 'landing-notices': landing, below }"
        :style="{ '--warning-bottom': warningBottom + 'px' }"
        label="Favorites notifications"
      />
    </ToastProvider>
  </Teleport>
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
.notice-title {
  min-width: 0;
  overflow-wrap: anywhere;
}
.notice-name {
  display: block;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.notice-title:not(:has(.notice-name)) {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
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
.ndv-notices.landing-notices,
dialog .ndv-notices {
  width: min(410px, calc(100% - 24px - env(safe-area-inset-left) - env(safe-area-inset-right)));
  right: max(12px, env(safe-area-inset-right));
  left: auto;
  transform: none;
  top: max(calc(70px + env(safe-area-inset-top)), calc(var(--warning-bottom) + 10px));
  bottom: auto;
}
.landing-notices.below {
  top: auto;
  bottom: max(10px, env(safe-area-inset-bottom));
}
dialog[open] .ndv-notices {
  top: calc(68px + env(safe-area-inset-top));
  bottom: auto;
}
@media (min-width: 590px) and (max-height: 500px) {
  dialog[open] .ndv-notices {
    left: max(12px, env(safe-area-inset-left));
    right: auto;
    width: min(410px, calc(100% - 335px - env(safe-area-inset-left)));
  }
}
</style>
