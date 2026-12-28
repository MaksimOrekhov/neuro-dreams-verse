<script setup lang="ts">
defineOptions({ name: 'MoonSky' })
import { deck, byId } from './catalog'
import { computed } from 'vue'
import { paint, cycle } from './art'
import { useMediaEvents } from '../snapshot'
import { exposure } from './state'
const events = useMediaEvents()
defineProps<{ id: number; hero: boolean }>()
const layers = computed(() => {
  const base = Math.floor(exposure.value)
  const amount = exposure.value - base
  const lower = { id: deck[cycle(base)].id, opacity: 1 }
  return amount ? [lower, { id: deck[cycle(base + 1)].id, opacity: amount }] : [lower]
})
const grain = Array.from({ length: 44 }, (_, i) => ({
  x: Math.sin(127 * i) * 495 + 500,
  y: ((i * 71) % 117) * 4.2 + Math.cos(i) * 8 + 80,
  r: i % 14 === 0 ? 1.45 : i % 4 === 0 ? 0.85 : 0.52,
  o: 0.24 + ((i * 17) % 20) / 31,
}))
</script>
<template>
  <div class="sky" :class="{ hero }" aria-hidden="true">
    <template v-if="hero">
      <div
        v-for="layer in layers"
        :key="layer.id"
        class="exposure"
        :style="[paint(layer.id), { opacity: layer.opacity }]"
      >
        <img
          v-bind="events"
          :src="byId(layer.id).src"
          fetchpriority="low"
          alt=""
          :style="{ objectPosition: byId(layer.id).landscape }"
        />
        <div class="light"></div>
      </div>
    </template>
    <Transition v-else name="relight">
      <div :key="id" class="exposure" :style="paint(id)">
        <img
          v-bind="events"
          :src="byId(id).src"
          fetchpriority="low"
          alt=""
          :style="{ objectPosition: byId(id).landscape }"
        />
        <div class="light"></div>
      </div>
    </Transition>
    <div class="shade"></div>
    <svg v-if="hero" class="dust" viewBox="0 0 1000 670" preserveAspectRatio="xMidYMid slice">
      <g v-once fill="currentColor">
        <circle v-for="(g, i) in grain" :key="i" :cx="g.x" :cy="g.y" :r="g.r" :opacity="g.o" />
      </g>
      <g fill="none" stroke="currentColor" stroke-width=".5">
        <path d="M-25 473 Q515 602 1034 143" opacity=".19" />
        <path d="M-25 481 Q512 599 1034 143" opacity=".29" />
        <path d="M-25 396 Q525 628 1034 292" opacity=".2" />
        <path d="M5 167 Q596 580 1093 421" opacity=".18" />
      </g>
    </svg>
  </div>
</template>
<style scoped>
.sky,
.exposure,
.shade,
.light,
.dust,
.sky img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.sky {
  position: fixed;
  overflow: hidden;
  z-index: -1;
  background: #080b11;
}
.exposure {
  background: var(--night);
}
/* Keep gradients and the tinted photograph together during cross-fades. */
.hero .exposure {
  will-change: opacity;
}
.sky img {
  object-fit: cover;
  opacity: 0.1;
  filter: saturate(0.6);
}
.light {
  background: radial-gradient(
    ellipse at 42% 34%,
    color-mix(in srgb, var(--light) 44%, transparent),
    transparent 63%
  );
}
.shade {
  background: linear-gradient(
    to bottom,
    rgba(4, 5, 11, 0.48),
    rgba(4, 5, 11, 0.13) 20%,
    rgba(4, 5, 11, 0.9) 80%
  );
}
.hero img {
  opacity: 0.34;
}
.hero .light {
  background:
    radial-gradient(
      ellipse at 50% 49%,
      var(--ink) 4%,
      color-mix(in srgb, var(--light) 78%, transparent) 37%,
      transparent 73%
    ),
    linear-gradient(
      109deg,
      transparent 11%,
      color-mix(in srgb, var(--ink) 10%, transparent) 23%,
      transparent 43%
    );
}
.hero .shade {
  background:
    linear-gradient(
      180deg,
      rgba(3, 5, 11, 0.88),
      transparent 29%,
      transparent 52%,
      rgba(5, 6, 12, 0.93) 84%,
      #05060b
    ),
    radial-gradient(ellipse at center, transparent 40%, rgba(3, 4, 10, 0.64) 90%);
}
.dust {
  color: var(--ink);
  opacity: 0.62;
  transition: color 0.18s;
}
.relight-enter-active,
.relight-leave-active {
  transition: opacity 0.5s ease;
}
.relight-enter-from,
.relight-leave-to {
  opacity: 0;
}
.relight-enter-active img {
  animation: drift 0.6s var(--ease);
}
@keyframes drift {
  from {
    transform: scale(1.05) translateX(1.3%);
  }
}
@media (max-aspect-ratio: 1/1) {
  .hero .light {
    background: radial-gradient(ellipse 75% 51% at 50% 45%, var(--light) 32%, transparent 93%);
  }
  .hero img {
    opacity: 0.25;
  }
}
</style>
