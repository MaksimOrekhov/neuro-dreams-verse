<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight } from '@lucide/vue'
import { byId, type Collection } from './catalog'
import { paint } from './art'
import { collectionLink, countWorks } from './browse'
import CollectionSave from './CollectionSave.vue'
import GalleryImage from './GalleryImage.vue'
import Title from './Title.vue'

const props = defineProps<{ collection: Collection; eager?: boolean; condensed?: boolean }>()
const fan = computed(() => {
  const { cover, members } = props.collection
  const images = new Set<string>()
  return [cover, ...members]
    .map(byId)
    .filter((w) => {
      if (images.has(w.src)) return false
      images.add(w.src)
      return true
    })
    .slice(0, 3)
})
</script>

<template>
  <article class="exhibit" :class="{ condensed }" :style="paint(collection.cover)">
    <div class="copy">
      <h2 :class="{ lengthy: collection.title.length > 40 }"><Title :text="collection.title" /></h2>
      <p>{{ collection.description }}</p>
      <div class="inline">
        <RouterLink
          :id="'collection-' + collection.id"
          :to="collectionLink(collection)"
          :aria-label="'View collection ' + collection.title"
          >View collection <ArrowUpRight
        /></RouterLink>
        <span>{{ countWorks(collection.members.length) }}</span>
        <CollectionSave class="save" :collection="collection" />
      </div>
    </div>
    <div class="stack" :class="{ pair: fan.length === 2 }">
      <GalleryImage
        v-for="(w, i) in fan"
        :key="w.id"
        :work="w"
        :style="paint(w.id)"
        :shared="i === 0"
        :eager="eager"
        :small="condensed"
      />
    </div>
  </article>
</template>

<style scoped>
.exhibit {
  display: grid;
  position: relative;
  align-items: center;
  grid-template-columns: minmax(0, 0.94fr) minmax(0, 1fr);
  gap: 3vw;
  padding: clamp(48px, 7vw, 128px) 4vw;
  background:
    radial-gradient(
      ellipse at 75% 50%,
      color-mix(in srgb, var(--light) 44%, transparent),
      transparent 58%
    ),
    linear-gradient(96deg, color-mix(in srgb, var(--night) 60%, #111525), var(--night));
  border-radius: 24px 96px;
  isolation: isolate;
  overflow: hidden;
}
.exhibit + .exhibit {
  margin-top: 32px;
}
.exhibit.condensed {
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  gap: clamp(28px, 4vw, 60px);
  padding: clamp(44px, 5vw, 82px) clamp(20px, 3vw, 54px) 28px;
  border-radius: 20px 60px;
  margin-top: 0;
  background:
    radial-gradient(
      ellipse at 50% 28%,
      color-mix(in srgb, var(--light) 44%, transparent),
      transparent 51%
    ),
    var(--night);
}
.condensed .stack {
  grid-row: 1;
  width: min(100%, 520px);
  justify-self: center;
}
.condensed .copy {
  align-self: stretch;
  gap: 16px;
  grid-template-rows: auto auto 1fr;
}
.condensed .copy h2 {
  font-size: clamp(36px, 3.8vw, 60px);
  max-width: 22ch;
}
.condensed .copy p {
  font-size: clamp(16px, 1.12vw, 20px);
}
.condensed .copy .inline {
  align-self: end;
}
.copy {
  display: grid;
  justify-items: start;
  gap: 26px;
  grid-template-columns: minmax(0, 1fr);
}
.copy h2 {
  max-width: 15ch;
  font-size: clamp(42px, 5.6vw, 92px);
}
.copy .lengthy {
  font-size: clamp(36px, 4vw, 64px);
  max-width: 30ch;
}
.copy p {
  font-size: clamp(16px, 1.23vw, 21px);
}
.copy .inline {
  font-size: 15px;
  gap: 20px;
  color: var(--faint);
  flex-wrap: wrap;
  justify-content: flex-start;
}
.copy a {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  font-weight: 680;
  min-height: 44px;
}
.copy a:after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
}
.save {
  position: relative;
  z-index: 3;
}
.stack {
  display: grid;
  place-items: center;
  grid-template-columns: minmax(0, 1fr);
}
.stack .picture {
  grid-area: 1/1;
  width: 44%;
  aspect-ratio: 2/3;
  border-radius: 4% 16% 4% 16% / 2.67% 10.67% 2.67% 10.67%;
  box-shadow: 0 16px 36px #0008;
  transition: transform 0.48s var(--ease);
}
.stack .picture:first-child {
  z-index: 1;
  transform: rotate(3deg);
}
.stack .picture:nth-child(2) {
  transform: translateX(-67%) rotate(-12deg) scale(0.84);
}
.stack .picture:nth-child(3) {
  transform: translateX(64%) rotate(16deg) scale(0.84);
}
.stack.pair .picture:first-child {
  transform: translateX(23%) rotate(8deg);
}
.stack.pair .picture:nth-child(2) {
  transform: translateX(-31%) rotate(-9deg) scale(0.91);
}
.stack .picture:has(button) {
  z-index: 3;
}
@media (hover: hover) {
  .exhibit:has(a:hover) .stack:not(.pair) .picture:first-child {
    transform: rotate(0) scale(1.05);
  }
  .exhibit:has(a:hover) .stack.pair .picture:first-child {
    transform: translateX(25%) rotate(5deg) scale(1.05);
  }
}
@media (max-width: 740px) {
  .exhibit,
  .exhibit.condensed {
    grid-template-columns: minmax(0, 1fr);
    padding: 11vw 20px 24px;
    gap: 10vw;
    border-radius: 16px 46px;
    background:
      radial-gradient(
        ellipse at 50% 28%,
        color-mix(in srgb, var(--light) 57%, transparent),
        transparent 51%
      ),
      var(--night);
  }
  .stack {
    grid-row: 1;
  }
  .copy {
    gap: 15px;
  }
  .copy .inline {
    font-size: 14px;
    gap: 12px;
  }
  .copy h2,
  .copy .lengthy {
    font-size: clamp(36px, 10.5vw, 54px);
  }
  .copy .lengthy {
    font-size: clamp(31px, 8.5vw, 44px);
  }
}
@media (max-width: 370px) {
  .copy .inline {
    font-size: 13px;
    gap: 8px;
  }
  .copy a {
    gap: 3px;
  }
  .copy a svg {
    width: 17px;
  }
}
</style>
