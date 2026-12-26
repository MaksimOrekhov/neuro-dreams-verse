<script setup lang="ts">
import { atmosphere } from '../atmosphere'
import { computed } from 'vue'
import { ArrowRight, ArrowUpRight, History } from '@lucide/vue'
import { type Wallpaper } from '../catalog'
import { snapshot, useMediaEvents } from '../snapshot'
const latest = computed(() => snapshot.value.latest)
const featuredVolumes = computed(() => snapshot.value.featuredVolumes)
import MoonCard from '../ui/MoonCard.vue'

const mediaEvents = useMediaEvents()
const props = defineProps<{ saved: number[]; recent: number[] }>()
defineEmits<{
  preview: [item: Wallpaper]
  toggle: [id: number]
  navigate: [name: string, tag?: string]
  clear: []
}>()
const history = computed(() => props.recent.flatMap((id) => snapshot.value.byId.get(id) ?? []))
</script>

<template>
  <div class="home">
    <section aria-labelledby="latest">
      <div class="heading">
        <h2 id="latest">New releases</h2>
        <div class="rule"></div>
        <a href="#/wallpapers" @click.exact.prevent="$emit('navigate', 'Wallpapers')"
          >View all <ArrowRight
        /></a>
      </div>
      <div class="releases">
        <MoonCard
          v-for="item in latest"
          :key="item.id"
          :item="item"
          :saved="saved.includes(item.id)"
          @open="$emit('preview', item)"
          @toggle="$emit('toggle', item.id)"
        />
      </div>
    </section>
    <section aria-labelledby="featured">
      <div class="heading">
        <h2 id="featured">
          {{ featuredVolumes.length === 1 ? 'Featured collection' : 'Featured collections' }}
        </h2>
        <div class="rule"></div>
        <a
          href="#/collections"
          aria-label="View all collections"
          @click.exact.prevent="$emit('navigate', 'Collections')"
          >View all <ArrowRight
        /></a>
      </div>
      <div class="posters">
        <a
          v-for="item in featuredVolumes"
          :key="item.id"
          :href="'#/collections/' + item.slug"
          :style="{ '--tint': atmosphere(item.cover) }"
          @click.exact.prevent="$emit('navigate', 'Collections', item.id)"
        >
          <img
            loading="lazy"
            :src="featuredVolumes.length === 1 ? item.cover.src : item.cover.variants.thumb.url"
            :style="{ objectPosition: item.cover.landscape }"
            alt=""
            v-bind="mediaEvents"
          />
          <span class="eyebrow"
            >{{ item.works.length }}
            {{ item.works.length === 1 ? 'wallpaper' : 'wallpapers' }}</span
          >
          <strong>{{ item.name }}</strong>
          <ArrowUpRight />
        </a>
      </div>
    </section>
    <section v-if="history.length" aria-labelledby="recent">
      <div class="heading">
        <h2 id="recent">Recently viewed</h2>
        <div class="rule"></div>
        <button aria-label="Clear recently viewed" @click="$emit('clear')">
          <History /> Clear
        </button>
      </div>
      <div class="history">
        <button v-for="item in history" :key="item.id" @click="$emit('preview', item)">
          <img :src="item.variants.thumb.url" loading="lazy" alt="" v-bind="mediaEvents" />
          <span
            >{{ item.name }}<small>{{ item.theme }}</small></span
          >
          <ArrowUpRight />
        </button>
      </div>
    </section>
    <a class="browse" href="#/wallpapers" @click.exact.prevent="$emit('navigate', 'Wallpapers')">
      Browse all wallpapers <ArrowRight />
    </a>
  </div>
</template>

<style scoped>
.home {
  position: relative;
}
section {
  margin-top: clamp(24px, 3vw, 44px);
}
.heading {
  margin-bottom: var(--space-4);
}
.heading h2 {
  font-size: clamp(26px, 5.8vw, 40px);
  text-wrap: balance;
}
.heading a,
.heading button,
.browse {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--accent);
  min-height: 44px;
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
}
.heading svg,
.history svg {
  width: 17px;
}
.releases,
.posters,
.history {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gap);
}
.releases :deep(.tile) {
  aspect-ratio: 0.72;
}
.posters,
.history {
  grid-template-columns: minmax(0, 1fr);
}
.posters a {
  position: relative;
  overflow: hidden;
  border-radius: var(--radius-xl);
  background: linear-gradient(115deg, #16111e, var(--tint));
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: start;
  gap: 6px;
  isolation: isolate;
  padding: 7%;
  aspect-ratio: 2.15;
}
.posters img {
  position: absolute;
  inset: 0 0 0 auto;
  width: 72%;
  height: 100%;
  object-fit: cover;
  mask-image: linear-gradient(90deg, transparent, black 65%);
  z-index: -1;
  transition: transform var(--slow) var(--ease);
}
.posters .eyebrow {
  color: #eadfee;
  font-size: 9px;
}
.posters strong {
  font: 500 clamp(38px, 5vw, 62px)/1 var(--serif);
  letter-spacing: -0.04em;
}
.posters a:only-child {
  width: 100%;
  min-width: 0;
  min-height: 196px;
  container-type: inline-size;
}
.posters a:only-child strong {
  max-width: 56%;
  letter-spacing: -0.02em;
  text-wrap: balance;
  font-size: clamp(24px, 6cqw, 62px);
  overflow-wrap: anywhere;
}
.posters a:only-child img {
  mask-image: linear-gradient(90deg, transparent, black 62%);
}
.posters svg {
  margin-top: 10px;
  width: 20px;
  height: 20px;
}
.history button {
  text-align: left;
  display: flex;
  align-items: center;
  gap: 14px;
  background: var(--surface);
  padding: 10px;
  border-radius: var(--radius);
  transition: background var(--motion);
}
.history img {
  width: 56px;
  aspect-ratio: 1;
  border-radius: 10px;
}
.history small {
  display: block;
  color: var(--muted);
  margin-top: 3px;
}
.history svg {
  margin-left: auto;
  margin-right: 8px;
  color: var(--muted);
}
.browse {
  display: flex;
  justify-content: center;
  width: fit-content;
  margin: 36px auto 0;
  border-radius: var(--pill);
  padding: 0 22px;
  gap: 12px;
  border: 1px solid var(--line);
  font-size: 14px;
}
.browse svg {
  width: 18px;
}
@media (min-width: 660px) {
  .posters,
  .history {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .releases {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .releases :deep(.tile-caption) {
    font-size: clamp(21px, 2.1vw, 30px);
    padding-inline: 14px;
  }
  .posters a:only-child {
    grid-column: 1 / -1;
    aspect-ratio: 3.1;
    padding: 4%;
  }
  .posters a {
    aspect-ratio: 1.9;
  }
}
@media (hover: hover) {
  .heading a:hover,
  .heading button:hover {
    color: white;
  }
  .posters a:hover img {
    transform: scale(1.045);
  }
  .history button:hover,
  .browse:hover {
    background: var(--raised);
  }
}
</style>
