<script setup lang="ts">
import { FolderPlus } from '@lucide/vue'
import type { Work } from './catalog'
import { workLink } from './art'
import { colors, dimensions } from './browse'
import WorkShare from './WorkShare.vue'
const props = defineProps<{ work: Work; phone?: boolean }>()
function isTag(tag: string) {
  return !props.work.themes.some((theme) => theme.toLowerCase() === tag.toLowerCase())
}
defineEmits<{ folder: []; close: [] }>()
</script>
<template>
  <div class="secondary">
    <button class="plain" @click="$emit('folder')">
      <FolderPlus />{{ phone ? 'Add to folder' : 'Folders' }}
    </button>
    <WorkShare :title="work.title" :path="workLink(work)" @invoked="$emit('close')" />
  </div>
  <p>{{ work.alt }}</p>
  <div class="metadata">
    <span>{{ dimensions(work) }}</span>
    <div class="colors" aria-label="Color palette" role="group">
      <RouterLink
        v-for="color in work.palette"
        :key="color"
        :title="color + ' artworks'"
        :aria-label="'Find ' + color + ' artworks'"
        :to="{ path: '/gallery', query: { palette: color.toLowerCase() } }"
      >
        <span :style="{ background: colors[color] }" />
      </RouterLink>
    </div>
  </div>
  <div class="tags">
    <RouterLink
      v-for="theme in work.themes"
      :key="theme"
      :to="{ path: '/gallery', query: { theme: theme.toLowerCase() } }"
      >{{ theme }}</RouterLink
    >
    <RouterLink
      v-for="tag in work.tags.filter(isTag)"
      :key="tag"
      :to="{ path: '/gallery', query: { q: tag } }"
      >{{ tag }}</RouterLink
    >
  </div>
</template>
<style scoped>
.secondary,
.tags,
.metadata,
.colors {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
.secondary {
  gap: 4px 22px;
}
p {
  margin-top: clamp(14px, 2.4vh, 36px);
  padding-top: clamp(16px, 2.6vh, 36px);
  border-top: 1px solid var(--line);
  font-size: clamp(16px, 1.2vw, 21px);
}
.metadata {
  gap: 12px;
  margin-top: 12px;
  color: var(--faint);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.colors a {
  display: grid;
  place-items: center;
  min-height: 44px;
  min-width: 44px;
}
.colors span {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
  transition: transform 0.2s;
}
.colors a:hover span {
  transform: scale(1.15);
}
.tags {
  column-gap: 16px;
}
.tags a {
  font-size: 15px;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ink);
}

@media (max-width: 740px) and (orientation: portrait) {
  .secondary,
  .tags,
  .metadata {
    justify-content: center;
  }
}
.extra-menu .secondary {
  display: grid;
  justify-content: stretch;
  gap: 0;
  margin-top: 12px;
}
.extra-menu .secondary :deep(.plain) {
  justify-content: flex-start;
  font-size: 16px;
  gap: 12px;
  min-height: 48px;
}
.extra-menu .metadata,
.extra-menu .tags {
  justify-content: flex-start;
}
.extra-menu p {
  margin-top: 12px;
}
</style>
