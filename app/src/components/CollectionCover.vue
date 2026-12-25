<script setup lang="ts">
import { atmosphere } from '../atmosphere'
import { useMediaEvents } from '../snapshot'
import { ArrowUpRight, Bookmark, Check } from '@lucide/vue'
import type { Volume } from '../collections'
const mediaEvents = useMediaEvents()
defineProps<{ volume: Volume; saved: boolean; detail?: boolean; wide?: boolean }>()
defineEmits<{ open: []; save: [] }>()
</script>
<template>
  <div class="cover" :class="{ detail, wide }" :style="{ '--tint': atmosphere(volume.cover) }">
    <img
      :src="detail || wide ? volume.cover.src : volume.cover.variants.thumb.url"
      :style="{ objectPosition: detail || wide ? volume.cover.landscape : volume.cover.portrait }"
      alt=""
      v-bind="mediaEvents"
    />
    <template v-if="detail">
      <div class="copy" :class="{ extended: volume.name.length > 14 }">
        <span class="eyebrow"
          >Collection {{ volume.number }} · {{ volume.works.length }}
          {{ volume.works.length === 1 ? 'wallpaper' : 'wallpapers' }}</span
        >
        <h1>{{ volume.name }}</h1>
        <p>{{ volume.description }}</p>
        <div
          class="palette"
          role="img"
          :aria-label="'Collection palette ' + volume.swatches.join(', ')"
        >
          <i
            v-for="tone in volume.swatches"
            :key="tone"
            :style="{ background: tone }"
            :title="tone"
          />
        </div>
        <button
          class="primary"
          :aria-pressed="saved"
          aria-label="Save collection"
          @click="$emit('save')"
        >
          <Check v-if="saved" /><Bookmark v-else />{{
            saved ? 'Saved in Favorites' : 'Save collection'
          }}
        </button>
      </div>
    </template>
    <a v-else :href="'#/collections/' + volume.slug" @click.exact.prevent="$emit('open')">
      <span v-if="!wide" class="number">{{ volume.number }}</span>
      <Bookmark v-if="saved" fill="currentColor" aria-label="Saved" />
      <span class="eyebrow"
        >{{ volume.works.length }}
        {{ volume.works.length === 1 ? 'wallpaper' : 'wallpapers' }}</span
      >
      <strong>{{ volume.name }} <ArrowUpRight /></strong>
      <span class="palette" aria-hidden="true"
        ><i v-for="tone in volume.swatches" :key="tone" :style="{ background: tone }"
      /></span>
    </a>
  </div>
</template>
<style scoped>
.cover {
  position: relative;
  isolation: isolate;
  border-radius: var(--radius-xl);
  overflow: hidden;
  background: linear-gradient(120deg, var(--tint), #0f0d17);
  container-type: inline-size;
}
img,
.cover::after {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -2;
  transition: transform var(--slow) var(--ease);
}
.cover::after {
  content: '';
  background:
    linear-gradient(#09061065, transparent 23%, transparent 38%, #070611e8 90%),
    linear-gradient(transparent 45%, var(--tint));
  z-index: -1;
  box-shadow: inset 0 0 0 1px var(--line);
  border-radius: inherit;
}
a {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  aspect-ratio: 0.684;
  padding: 9%;
  min-height: 210px;
}
a:focus-visible {
  outline-offset: -4px;
  border-radius: inherit;
}
.number,
a > svg {
  position: absolute;
  top: 7%;
  font: 600 16px var(--serif);
  text-shadow: 0 1px 5px #000;
}
.number {
  left: 10%;
}
a > svg {
  right: 10%;
  width: 18px;
}
.eyebrow {
  color: #f2e8ff;
  font-size: clamp(8px, 4cqw, 10px);
  letter-spacing: 0.13em;
}
strong {
  font: 550 clamp(23px, 15cqw, 48px)/1.1 var(--serif);
  display: flex;
  align-items: center;
  justify-content: space-between;
  letter-spacing: -0.03em;
  margin: 4px 0 12px;
}
strong svg {
  width: clamp(15px, 9cqw, 26px);
}
.palette {
  display: flex;
  gap: 5px;
}
i {
  border-radius: 50%;
  width: clamp(11px, 6cqw, 18px);
  aspect-ratio: 1;
  box-shadow: inset 0 0 0 1px #ffffff38;
}
.wide a {
  aspect-ratio: 1;
  padding: 7%;
}
.wide .eyebrow {
  justify-content: flex-start;
}
.wide strong {
  font-size: clamp(28px, 8cqw, 54px);
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.wide strong svg {
  flex: none;
}
@container (max-width:579px) {
  .copy.extended {
    padding: clamp(125px, 37cqw, 175px) 6% 18px;
  }
  .extended h1 {
    font-size: clamp(32px, 10cqw, 48px);
    text-wrap: balance;
    letter-spacing: -0.02em;
  }
  .extended p {
    line-height: 1.42;
    margin-bottom: 12px;
  }
  .extended button {
    margin-top: 14px;
  }
}
@container (min-width:580px) {
  .wide img {
    left: auto;
    width: 66%;
    mask-image: linear-gradient(90deg, transparent, black 55%);
  }
  .wide::after {
    background: linear-gradient(90deg, #090612a1, transparent 70%);
  }
  .wide a {
    aspect-ratio: 2.8;
    padding: 5%;
    justify-content: center;
    align-items: flex-start;
  }
  .wide strong {
    max-width: 54%;
    font-size: min(5.2cqw, 64px);
    margin: 10px 0 22px;
  }
  .wide strong svg {
    position: absolute;
    bottom: 9%;
    right: 5%;
  }
}
.detail {
  margin-bottom: 26px;
}
.detail img {
  height: clamp(238px, 68cqw, 310px);
  mask-image: linear-gradient(black 52%, transparent);
}
.detail::after {
  background: linear-gradient(transparent 33%, #0d0a1699 67%);
}
.copy {
  padding: clamp(158px, 47cqw, 214px) 7% 24px;
}
h1 {
  font: 500 clamp(48px, 12cqw, 80px)/1 var(--serif);
  margin: 7px 0 10px;
  letter-spacing: -0.04em;
}
p {
  font-size: 14px;
  color: #e4deed;
  max-width: 40ch;
  margin: 0 0 16px;
  line-height: 1.55;
}
button {
  margin-top: 22px;
  min-width: 196px;
}
button[aria-pressed='true'] {
  background: #ffffff12;
  color: white;
  box-shadow: inset 0 0 0 1px #ffffff45;
}
@container (min-width:580px) {
  .detail img {
    left: auto;
    width: 61%;
    height: 100%;
    mask-image: linear-gradient(90deg, transparent, black 54%);
  }
  .detail::after {
    background: linear-gradient(90deg, #090612a1, transparent 75%);
  }
  .copy {
    padding: 5%;
    width: 55%;
  }
  h1 {
    font-size: clamp(52px, 8cqw, 86px);
  }
  p {
    font-size: 15px;
  }
}
@media (hover: hover) {
  .cover:not(.detail):hover img {
    transform: scale(1.05);
  }
}
</style>
