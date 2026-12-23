<script setup lang="ts">
import {
  DialogRoot,
  DialogPortal,
  DialogOverlay,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  DialogTrigger,
} from 'reka-ui'
import { X } from '@lucide/vue'
defineProps<{ title: string; description: string; sheet?: boolean }>()
const open = defineModel<boolean>({ default: false })
</script>
<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger as-child><slot name="trigger" /></DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="veil" />
      <DialogContent class="panel" :class="{ sheet }">
        <DialogTitle class="title">{{ title }}</DialogTitle>
        <DialogDescription class="description">{{ description }}</DialogDescription>
        <slot />
        <DialogClose class="icon close" aria-label="Close"><X /></DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
<style scoped>
.veil,
.panel {
  position: fixed;
  z-index: 20;
}
.veil {
  inset: 0;
  background: #06050bcc;
  backdrop-filter: blur(9px);
}
.panel {
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: min(440px, 93vw);
  max-height: 92dvh;
  overflow: auto;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-xl);
  padding: var(--space-6);
  box-shadow: 0 20px 100px #0009;
  animation: open var(--motion);
}
.sheet {
  top: auto;
  bottom: 0;
  transform: translateX(-50%);
  width: min(100%, 560px);
  border-radius: 26px 26px 0 0;
  padding-bottom: calc(24px + env(safe-area-inset-bottom));
  animation: up var(--motion);
}
.title {
  font: 600 32px/1.1 var(--serif);
  margin: 0 28px 10px 0;
}
.description {
  color: var(--muted);
  margin: 0 0 24px;
}
.close {
  position: absolute;
  right: 12px;
  top: 14px;
}
@keyframes open {
  from {
    opacity: 0;
    scale: 0.98;
  }
}
@keyframes up {
  from {
    transform: translate(-50%, 100%);
  }
}
</style>
