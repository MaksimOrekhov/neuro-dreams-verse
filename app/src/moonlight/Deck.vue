<script setup lang="ts">
defineOptions({ name: 'MoonDeck' })
import { computed } from 'vue'
import { ArrowLeft, ArrowRight, ArrowUpRight, Pause, Play, Smartphone } from '@lucide/vue'
import { artOrder, deck } from './catalog'
import { picked, exposure } from './state'
import { pad, previewLink, workLink, cycle, interpolate } from './art'
import { useDeckMotion } from './deckMotion'
import DeckPlate from './DeckPlate.vue'
import Heart from './Heart.vue'
import Title from './Title.vue'

const n = deck.length
const digits = pad(n).length
const accents = computed(() => {
  const lower = Math.floor(exposure.value)
  return interpolate(deck[cycle(lower)].id, deck[cycle(lower + 1)].id, exposure.value - lower)
})
const selected = computed(() => deck[picked.value])
const {
  motionSource,
  fan,
  cards,
  running,
  playing,
  autoplay,
  period,
  interval,
  turn,
  down,
  cancel,
  click,
  hover,
  focus,
  toggle,
  schedule,
} = useDeckMotion()
const autoplayLabel = computed(() => (playing.value ? 'Pause slideshow' : 'Start slideshow'))

function open() {
  artOrder.value = deck.map((w) => w.id)
}

function choose(event: MouseEvent, slot: number) {
  click(event, slot)
  if (!event.defaultPrevented) open()
}
</script>

<template>
  <section
    v-if="selected"
    class="deck"
    :data-motion-source="motionSource"
    :data-slide="picked + 1"
    :data-autoplay="autoplay"
    :data-interval="interval"
    aria-label="Featured artworks"
    :aria-roledescription="n > 1 ? 'carousel' : undefined"
    :class="{
      running,
      many: n > 4,
      solo: n === 1,
      pair: n === 2,
      extended: selected.title.length > 30,
    }"
    @focusin="focus"
  >
    <div
      ref="fan"
      data-deck
      class="fan"
      @pointerdown="down"
      @lostpointercapture.self="cancel"
      @pointerenter="hover"
      @pointerleave="hover"
    >
      <div class="snap-track" aria-hidden="true">
        <span v-for="work in deck" :key="work.id" />
      </div>
      <RouterLink
        v-for="{ work, index, slot, style, opacity, veil } in cards"
        :id="'card-' + work.id"
        :key="work.id"
        class="seat"
        :data-card="work.id"
        :data-current="index === picked"
        :aria-label="(index === picked ? 'Open ' : 'Show ') + work.title"
        :to="workLink(work)"
        :aria-hidden="opacity < 0.2"
        :tabindex="index === picked ? 0 : -1"
        :style="style"
        draggable="false"
        @click.capture="choose($event, slot)"
      >
        <DeckPlate
          :work="work"
          :active="index === picked"
          :veil="veil"
          :far="Math.min(Math.abs(index - picked), n - Math.abs(index - picked)) >= 2"
        />
      </RouterLink>
    </div>
    <div v-if="n > 1" class="pager" :style="accents">
      <button
        class="round turn prev"
        data-act="prev"
        aria-label="Previous artwork"
        @click="turn(-1)"
      >
        <ArrowLeft />
      </button>
      <button
        class="position"
        data-act="autoplay"
        :title="autoplayLabel"
        :aria-label="autoplayLabel + ' · ' + pad(picked + 1) + ' ' + pad(n)"
        :aria-description="'Slide ' + (picked + 1) + ' of ' + n"
        @click="toggle"
      >
        <span :style="{ width: digits * 0.75 + 'em' }">{{ pad(picked + 1) + ' ' }}</span>
        <span class="meter" aria-hidden="true">
          <span v-if="n <= 13" v-memo="[picked]" class="ticks">
            <i v-for="i in n" :key="i" :class="{ on: i === picked + 1 }"></i>
          </span>
          <span v-else class="track">
            <i :style="{ '--offset': picked / (n - 1) - 1 }"></i>
          </span>
          <span
            v-if="autoplay === 'running'"
            :key="period"
            class="countdown"
            :style="{ animationDuration: interval + 'ms' }"
          ></span>
        </span>
        <span>{{ pad(n) }}</span>
        <Pause v-if="playing" fill="currentColor" /><Play v-else fill="currentColor" />
      </button>
      <button class="round turn next" data-act="next" aria-label="Next artwork" @click="turn(1)">
        <ArrowRight />
      </button>
    </div>
    <div
      class="caption"
      :style="accents"
      :aria-live="playing ? 'off' : 'polite'"
      aria-atomic="true"
    >
      <span v-if="n > 1" class="sr">{{ picked + 1 }} of {{ n }}</span>
      <h1
        :class="{
          wide: selected.title.length > 18,
          long: selected.title.length > 36,
        }"
      >
        <RouterLink id="feature-title" :to="workLink(selected)" @click="open">
          <span :key="selected.id" class="reveal"><Title :text="selected.title" /></span>
        </RouterLink>
      </h1>
    </div>
    <div class="actions" :style="accents" @pointerdown="schedule">
      <RouterLink
        id="deck-preview"
        class="button primary"
        :to="previewLink(selected)"
        data-act="preview"
        @click="open"
      >
        <Smartphone /> Preview
      </RouterLink>
      <Heart :work="selected" />
      <RouterLink class="plain" :to="workLink(selected)" @click="open"
        >Details <ArrowUpRight
      /></RouterLink>
    </div>
  </section>
</template>

<style scoped>
.deck {
  --card: min(40svh, 32.5vw, 568px);
  --side: min(44vw, calc(var(--card) * 1.65 + 52px));
  --top: max(3svh, calc(42.2svh - var(--nav) - var(--card) * 0.75));
  --heading: clamp(48px, min(8.7svh, 7.2vw), 96px);
  position: relative;
  display: flex;
  align-items: center;
  flex-direction: column;
  min-height: calc(100svh - var(--nav) - var(--dock));
  overflow: clip;
  padding-bottom: 2svh;
}
.deck.many {
  --card: min(39svh, 22vw, 540px);
  --side: min(
    calc(50vw - 34px - max(env(safe-area-inset-left), env(safe-area-inset-right))),
    46vw,
    calc(var(--card) * 2.21 + 46px)
  );
}
.deck.solo {
  --card: min(43svh, 42vw, 620px);
}
.fan {
  position: relative;
  display: grid;
  place-items: center;
  isolation: isolate;
  width: 100%;
  height: calc(var(--card) * 1.5);
  margin: var(--top) 0 3.5svh;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
.snap-track {
  /* Embla measures offsetLeft. The snap track and its slides need a common origin. */
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  width: max(100px, calc(var(--card) * 0.79));
  width: round(nearest, max(100px, var(--card) * 0.79), 1px);
  height: 1px;
  visibility: hidden;
  pointer-events: none;
}
.snap-track > span {
  flex: 0 0 100%;
}
.fan,
.seat {
  touch-action: pan-y pinch-zoom;
}
.deck:not(.solo) .fan {
  cursor: grab;
}
.seat {
  position: absolute;
  grid-area: 1/1;
  width: var(--card);
  height: 100%;
  border-radius: 4% 16% 4% 16% / 2.67% 10.67% 2.67% 10.67%;
  outline-offset: 7px;
  -webkit-user-drag: none;
  cursor: pointer;
}
.seat[aria-hidden='true'] {
  pointer-events: none;
}
.running .seat,
.deck.running .fan {
  cursor: grabbing;
}
.running .seat {
  will-change: transform;
}
.running .seat :deep(.veil) {
  will-change: opacity;
}
.running .seat :deep(svg) {
  filter: none;
}
/* The gesture itself interpolates these colors. A second easing curve would
   make the title and Preview trail the portrait when changing direction. */
.running .primary,
.running .turn,
.running .ticks i {
  transition-property: transform;
}
.caption :deep(em) {
  transition: none;
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .deck:not(.running) .seat:hover .plate {
    transform: translateY(-2%) scale(1.015);
  }
  .deck:not(.running) .seat:hover :deep(.veil) {
    --veil-strength: 0.5;
  }
  .deck:not(.running) .seat:active .plate {
    transform: scale(0.978);
  }
}
.turn {
  position: absolute;
  top: calc(var(--top) + var(--card) * 0.75);
  left: calc(50% - var(--side));
  transform: translate(-50%, -50%);
  width: clamp(50px, 3.9vw, 70px);
  height: clamp(50px, 3.9vw, 70px);
  background: #080d19c7;
  color: var(--ink);
}
.turn.next {
  left: calc(50% + var(--side));
}
.turn:active {
  transform: translate(-50%, -50%) scale(0.91);
}
.turn .lucide {
  width: 50%;
  height: 50%;
  stroke-width: 1.45;
}
.pager,
.position,
.ticks {
  display: flex;
  align-items: center;
}
.position {
  position: relative;
  isolation: isolate;
  min-height: 44px;
  gap: 14px;
  font-variant-numeric: tabular-nums;
  font-weight: 640;
  letter-spacing: 0.04em;
  font-size: 14px;
  color: #f0f3ff;
}
.position::before {
  content: '';
  position: absolute;
  inset: -5px -25px;
  z-index: -1;
  background: radial-gradient(ellipse at center, #040713bb 38%, #05081466 60%, transparent 73%);
  pointer-events: none;
}
.position > span:first-child,
.position:hover {
  color: var(--ink);
}
.position > span:first-child {
  text-align: right;
}
.position .lucide {
  width: 14px;
  height: 14px;
  transition: transform 0.18s var(--ease);
}
.position:active .lucide {
  transform: scale(0.8);
}
.meter {
  position: relative;
}
.countdown {
  position: absolute;
  inset: auto 0 -7px;
  height: 2px;
  background: var(--ink);
  transform-origin: left;
  animation: progress linear both;
}
@keyframes progress {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .countdown {
    display: none;
  }
}
.ticks,
.track {
  transform: skewX(-26deg);
}
.ticks {
  gap: 6px;
}
.ticks i,
.track {
  display: block;
  width: clamp(7px, 1vw, 22px);
  height: 4px;
  background: #ffffff60;
  transition:
    background-color 0.25s,
    transform 0.25s;
}
.ticks i.on {
  background: var(--ink);
  transform: scaleY(1.85);
}
.track {
  width: 120px;
  overflow: hidden;
}
.track i {
  display: block;
  height: 100%;
  background: var(--ink);
  /* The first item keeps a visible marker even in a 1,000-work catalogue. */
  transform: translateX(calc(var(--offset) * (100% - 3px)));
  transition: transform 0.25s;
}
.caption {
  display: grid;
  place-items: center;
  min-height: var(--heading);
  max-width: 100%;
  margin: 0 auto 2.65svh;
  padding: 0 var(--pad);
  text-align: center;
}
.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
h1 {
  min-width: 0;
  font-size: var(--heading);
  line-height: 1;
}
h1.long {
  font-size: clamp(24px, min(4.1svh, 3.55vw), 47px);
  max-width: 58ch;
}
#feature-title {
  display: grid;
  align-items: center;
  min-height: 44px;
}
.reveal {
  animation: caption 0.32s var(--ease);
}
@keyframes caption {
  from {
    transform: translateY(0.13em);
    opacity: 0.85;
  }
}
@media (prefers-reduced-motion: reduce) {
  .reveal {
    animation: none;
  }
}
.actions {
  gap: 14px;
}
.actions .plain {
  margin-left: 10px;
  color: #edf0f5;
}
.actions .plain:hover {
  color: var(--ink);
}
@media (max-aspect-ratio: 6/5) {
  .deck,
  .deck.many,
  .deck.solo {
    --card: min(39svh, 51vw);
    --heading: min(7.5svh, 9.3vw);
    --top: 4svh;
  }
  .seat {
    --slope: 0.51;
  }
  .pager {
    gap: clamp(22px, 6vw, 48px);
  }
  .turn,
  .turn.next {
    position: static;
    transform: none;
    width: 46px;
    height: 46px;
    min-width: 46px;
    min-height: 46px;
  }
  .turn:active {
    transform: scale(0.94);
  }
  .caption {
    margin: 1svh auto 3svh;
  }
  h1.wide {
    font-size: min(6.6svh, 7.2vw);
  }
  h1.long {
    font-size: min(3.1svh, 3.55vw);
  }
}
@media (max-width: 740px) {
  .deck,
  .deck.many,
  .deck.solo {
    --card: min(27.5svh, 60vw);
    --heading: min(7svh, 11.9vw, 54px);
    --top: 3svh;
    padding-bottom: 1svh;
    min-height: auto;
  }
  .seat {
    --slope: 1;
  }
  .fan {
    margin-bottom: 3svh;
  }
  .caption {
    min-height: min(17vw, 78px);
    margin: 1svh auto 2svh;
    padding-inline: 12px;
  }
  h1.wide {
    /* Fit two lines in the 17vw / 78px caption without moving the actions. */
    font-size: min(6.7svh, 8.45vw, 39px);
  }
  .extended .caption {
    min-height: min(18vw, 111px);
  }
  .extended h1.wide {
    font-size: min(6.7svh, 8.7vw, 48px);
  }
  h1.long,
  .extended h1.long {
    font-size: clamp(18px, 6vw, 36px);
  }
  .actions {
    gap: 11px;
  }
  .actions .plain {
    margin-left: 4px;
  }
  .position {
    gap: 10px;
    font-size: 13px;
    min-width: 0;
  }
  .position > :not(.meter) {
    flex-shrink: 0;
  }
  .meter {
    min-width: 0;
    max-width: calc(100vw - 246px);
  }
  .track {
    max-width: 100%;
  }
  .ticks {
    gap: clamp(2px, 0.75vw, 4px);
  }
  .ticks i {
    width: 10px;
    min-width: 3px;
  }
  .pager {
    max-width: calc(100% - 18px);
    gap: clamp(10px, 3.6vw, 20px);
  }
}
@media (max-height: 700px) and (max-width: 740px) {
  .deck,
  .deck.many,
  .deck.solo {
    --card: min(calc(37svh - 52px), 59vw);
    --top: 2.5svh;
  }
  .caption {
    margin: 0.7svh auto 1.8svh;
  }
  .fan {
    margin-bottom: 2.5svh;
  }
}
@media (max-height: 650px) and (min-width: 741px) {
  .deck,
  .deck.many,
  .deck.solo {
    --card: 35svh;
    --heading: 7svh;
    --top: 3svh;
  }
}
@media (max-height: 500px) and (orientation: landscape) {
  .deck,
  .deck.many,
  .deck.solo {
    --card: 37svh;
    --heading: 8svh;
    --top: 16px;
  }
  .deck .caption {
    min-height: var(--heading);
  }
  h1.wide,
  .extended h1.wide {
    font-size: var(--heading);
  }
  h1.long,
  .extended h1.long {
    font-size: 20px;
  }
  .seat {
    --slope: 0;
  }
}
@media (max-aspect-ratio: 41/100) {
  .caption {
    position: relative;
    isolation: isolate;
  }
  .caption::before {
    content: '';
    position: absolute;
    inset: -22px -45px;
    z-index: -1;
    background: radial-gradient(ellipse, #060a18b0 28%, transparent 73%);
    pointer-events: none;
  }
}
@media (max-height: 540px) and (orientation: landscape) {
  .deck,
  .deck.many,
  .deck.solo {
    --top: 6px;
    --card: min(36svh, max(72px, calc((100svh - var(--nav) - var(--dock) - 154px) / 1.5)));
    padding-bottom: 4px;
  }
  .fan {
    margin-bottom: 4px;
  }
  .deck .caption {
    margin: 0 auto 2px;
    min-height: 44px;
  }
}
</style>
