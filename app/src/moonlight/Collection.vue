<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeft, ArrowRight, Check, Heart } from '@lucide/vue'
import { artOrder, byId, collections, type Collection } from './catalog'
import { workLink } from './art'
import { collectionLink, countWorks } from './browse'
import { addSaved, saved } from './state'
import Title from './Title.vue'
import CollectionSave from './CollectionSave.vue'
import GalleryImage from './GalleryImage.vue'
import Gallery from './Gallery.vue'
import WorkShare from './WorkShare.vue'

defineOptions({ name: 'CollectionDetails' })
const props = defineProps<{ collection: Collection }>()
const cover = computed(() => byId(props.collection.cover))
const unsaved = computed(() => {
  const held = new Set(saved.value)
  return props.collection.members.filter((id) => !held.has(id))
})
const index = computed(() => collections.findIndex((c) => c.id === props.collection.id))
function adjacent(offset: number) {
  return collections[(index.value + offset + collections.length) % collections.length]
}
</script>

<template>
  <div class="wrap collection">
    <div class="navigation">
      <RouterLink class="plain" to="/collections"><ArrowLeft />All collections</RouterLink>
      <div v-if="collections.length > 1" class="inline">
        <RouterLink
          v-if="collections.length > 2"
          class="plain"
          aria-label="Previous collection"
          :title="adjacent(-1).title"
          :to="collectionLink(adjacent(-1))"
          ><ArrowLeft
        /></RouterLink>
        <RouterLink
          class="plain"
          aria-label="Next collection"
          :title="adjacent(1).title"
          :to="collectionLink(adjacent(1))"
          >Next <ArrowRight
        /></RouterLink>
      </div>
    </div>
    <div class="series">
      <div class="intro">
        <h1 :class="{ lengthy: collection.title.length > 40 }">
          <Title :text="collection.title" />
        </h1>
        <div class="meta">
          <span>{{ countWorks(collection.members.length) }}</span>
          <div
            class="colors"
            role="img"
            :aria-label="'Collection palette, ' + collection.swatches.join(', ')"
          >
            <span
              v-for="color in collection.swatches"
              :key="color"
              :style="{ background: color }"
            />
          </div>
        </div>
      </div>
      <div class="cover">
        <GalleryImage :work="cover" eager detail />
        <RouterLink
          id="collection-cover"
          :to="workLink(cover)"
          :aria-label="'View ' + cover.title"
          @click="artOrder = collection.members"
        />
      </div>
      <p>{{ collection.description }}</p>
      <div class="actions">
        <CollectionSave :collection="collection" label />
        <button class="button" :disabled="!unsaved.length" @click="addSaved(unsaved)">
          <component :is="unsaved.length ? Heart : Check" />{{
            unsaved.length ? 'Save all' : 'All saved'
          }}
        </button>
        <div class="inline">
          <WorkShare :title="collection.title" :path="collectionLink(collection)" />
        </div>
      </div>
    </div>
    <Gallery :collection="collection" />
  </div>
</template>

<style scoped>
.collection {
  padding-top: 12px;
}
.navigation,
.meta,
.colors {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.navigation {
  justify-content: space-between;
  margin-bottom: clamp(16px, 2.4vw, 36px);
}
.navigation a {
  min-width: 44px;
}
.series {
  display: grid;
  grid-template-columns: minmax(0, 1.52fr) minmax(0, 1fr);
  column-gap: 5vw;
  row-gap: 22px;
  align-items: center;
  margin-bottom: clamp(26px, 4vw, 86px);
}
.intro {
  align-self: end;
}
h1 {
  max-width: 22ch;
}
h1.lengthy {
  font-size: clamp(36px, 4vw, 68px);
}
.meta {
  color: var(--faint);
  font-size: 15px;
  margin-top: 22px;
}
.colors {
  gap: 6px;
}
.colors span {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px var(--line);
}
.cover {
  grid-area: 1/2/4/3;
  width: min(78%, 28svh);
  justify-self: center;
  position: relative;
  transform: rotate(3deg);
}
.cover a {
  position: absolute;
  inset: 0;
  border-radius: inherit;
}
.picture,
.cover {
  border-radius: 4% 16% 4% 16% / 2.67% 10.67% 2.67% 10.67%;
}
.picture {
  aspect-ratio: 2/3;
  box-shadow: 0 16px 38px #0007;
}
p {
  font-size: clamp(16px, 1.23vw, 21px);
}
.actions {
  align-self: start;
  justify-content: flex-start;
}
.actions .inline {
  gap: 20px;
}
@media (max-width: 740px) {
  .collection {
    padding-top: 0;
  }
  .navigation {
    gap: 4px;
  }
  .navigation .inline {
    gap: 5px;
  }
  .series {
    grid-template-columns: minmax(0, 1fr) 28%;
    column-gap: 12px;
    row-gap: 18px;
  }
  .intro {
    align-self: center;
  }
  h1 {
    font-size: clamp(33px, 9vw, 54px);
  }
  h1.lengthy {
    font-size: clamp(28px, 7vw, 40px);
  }
  .intro:has(.lengthy) {
    grid-column: span 2;
  }
  .intro:has(.lengthy) + .cover {
    grid-area: 2/2;
  }
  .series:has(.lengthy) p {
    grid-column: 1;
  }
  .cover {
    grid-area: 1/2;
    width: 96%;
  }
  p,
  .actions {
    grid-column: span 2;
  }
  .meta {
    gap: 8px;
    margin-top: 12px;
    font-size: 14px;
  }
  .colors span {
    width: 15px;
    height: 15px;
  }
  .actions {
    gap: 6px 12px;
  }
  .actions .button {
    padding-inline: 13px;
  }
}
</style>
