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
defineProps<{
  title: string
  description: string
  sheet?: boolean
  split?: boolean
  branded?: boolean
}>()
const open = defineModel<boolean>({ default: false })
</script>
<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger as-child><slot name="trigger" /></DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="veil" />
      <DialogContent class="panel" :class="{ sheet, branded, split }">
        <DialogTitle class="title"
          ><img v-if="branded" src="/logo.svg" width="36" height="36" alt="" />{{
            title
          }}</DialogTitle
        >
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
.split {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto;
  overflow: hidden;
  max-height: min(92dvh, calc(100dvh - env(safe-area-inset-top)));
  padding: 18px max(16px, env(safe-area-inset-right)) calc(12px + env(safe-area-inset-bottom))
    max(16px, env(safe-area-inset-left));
}
.split .description {
  margin-bottom: 14px;
  font-size: 14px;
}
@media (max-height: 420px) {
  .split {
    padding-top: 10px;
  }
  .split .title {
    font-size: 25px;
    margin-bottom: 4px;
  }
  .split .description {
    margin-bottom: 6px;
  }
  .split .close {
    top: 5px;
  }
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
.branded {
  background: radial-gradient(ellipse at 0 0, #ac81ff22, transparent 58%), var(--surface);
  overscroll-behavior: contain;
}
.branded:focus-visible {
  outline: 1px solid #cfb8ff70;
  outline-offset: -1px;
}
.branded .close {
  width: 44px;
  height: 44px;
}
.branded .title {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-right: 40px;
}
.branded img {
  filter: drop-shadow(0 2px 10px #be95ff44);
}
.branded[data-state='closed'] {
  animation: fade var(--fast) ease-in;
}
@keyframes fade {
  to {
    opacity: 0;
  }
}
@media (max-height: 700px), (max-width: 375px) {
  .branded {
    padding: 14px 16px calc(10px + env(safe-area-inset-bottom));
    max-height: calc(100dvh - env(safe-area-inset-top) - 8px);
  }
  .branded .title {
    font-size: 26px;
    gap: 8px;
    margin-bottom: 8px;
    min-height: 36px;
  }
  .branded img {
    width: 28px;
    height: 28px;
  }
  .branded .description {
    font-size: 14px;
    margin-bottom: 12px;
  }
  .branded .close {
    top: 9px;
    right: 9px;
  }
}
</style>
