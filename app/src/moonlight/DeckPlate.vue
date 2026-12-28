<script setup lang="ts">
import { useMediaEvents } from '../snapshot'
import { paint } from './art'
import type { Work } from './catalog'

const events = useMediaEvents()
defineProps<{ work: Work; active: boolean; far?: boolean; veil?: number }>()
</script>

<template>
  <span class="plate" :style="[paint(work.id), { '--edge': active ? 1 : 0 }]">
    <img
      v-memo="[work, far, active]"
      v-bind="events"
      :src="work.src"
      :srcset="
        far
          ? work.thumb +
            ' ' +
            work.variants.thumb.width +
            'w, ' +
            work.src +
            ' ' +
            work.variants.preview.width +
            'w'
          : undefined
      "
      sizes="(max-width:740px) 100px, 360px"
      :alt="work.alt"
      :fetchpriority="active ? 'high' : 'low'"
      :data-shared="active ? work.slug : undefined"
      draggable="false"
    />
    <span class="veil" :style="{ opacity: `calc(${veil || 0} * var(--veil-strength, 1))` }"></span>
    <svg v-once aria-hidden="true" viewBox="0 0 320 480" fill="none" stroke="currentColor">
      <g v-for="i in [0, 1]" :key="i" :transform="i ? 'translate(320 480) rotate(180)' : ''">
        <path d="M8 104V35Q31 31 35 8H137M183 8H261Q312 8 312 59V135M235 8Q303 8 312 79" />
        <path d="M8 27Q25 23 27 8H15Q8 8 8 15ZM8 69Q12 10 69 8" />
        <path
          stroke="none"
          fill="currentColor"
          d="M15 10Q16 15 21 15Q16 16 15 21Q14 16 10 15Q14 15 15 10M26 20Q27 26 33 27Q27 28 26 34Q25 28 19 27Q25 26 26 20M51 5l4 3-4 3-4-3zM8 47l3 4-3 4-3-4zM266 12Q296 18 309 54Q296 23 266 12Z"
        />
      </g>
      <path d="M137 8H183M94 472Q130 472 146 454Q160 438 174 454Q190 472 226 472" />
      <path
        d="M102 472Q128 472 140 464M218 472Q192 472 180 464M160 443V438M149 446l-3-5M171 446l3-5"
      />
      <circle cx="160" cy="461" r="13" />
      <path
        fill="currentColor"
        stroke="none"
        d="M160 453A9 9 0 1 0 169 463C163 469 153 461 160 453ZM164 452Q165 457 169 457Q165 458 164 462Q163 458 159 457Q163 457 164 452"
      />
    </svg>
  </span>
</template>

<style scoped>
.plate,
img,
.veil,
svg,
.plate::after,
.plate::before {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  border-radius: inherit;
}
.plate {
  color: #f2f4ff;
  background: var(--night);
  box-shadow:
    0 24px 42px -10px #020413bd,
    0 6px 12px #01051987;
  transition: transform 0.32s var(--ease);
}
.plate::before {
  content: '';
  opacity: var(--edge);
  transition: opacity 0.24s;
  box-shadow: 0 -7px 31px -6px color-mix(in srgb, var(--ink) 45%, transparent);
}
img {
  object-fit: cover;
  object-position: var(--pos);
}
.veil {
  background: linear-gradient(180deg, var(--night), var(--base) 93%);
}
.plate::after {
  content: '';
  opacity: calc(0.55 + 0.45 * var(--edge));
  box-shadow:
    inset 0 0 0 1.5px #dce1f9,
    inset 0 0 16px #02041673;
}
svg {
  opacity: calc(0.36 + 0.64 * var(--edge));
  transition: opacity 0.24s;
  filter: drop-shadow(0 1px 1.5px #071028bf);
}
</style>
