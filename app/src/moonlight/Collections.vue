<script setup lang="ts">
import { computed } from 'vue'
import { useBrowsePage } from './browsePage'
import { collections } from './catalog'
import { findCollections } from './browse'
import { useSearch } from './browseRoute'
import GallerySearch from './GallerySearch.vue'
import CollectionCard from './CollectionCard.vue'

const { search, change } = useSearch()
const found = computed(() => findCollections(collections, search.value))
const { limit, page, showMore } = useBrowsePage(() => found.value, 24, 'collection-')
</script>

<template>
  <div class="wrap">
    <div class="heading">
      <h1>Collections</h1>
      <GallerySearch
        v-if="collections.length > 1 || search"
        label="Search collections"
        :model-value="search"
        @update:model-value="change"
      />
    </div>
    <CollectionCard v-for="(c, i) in page" :key="c.id" :collection="c" :eager="i === 0" />
    <button v-if="found.length > limit" class="button more" @click="showMore">
      Show more collections
    </button>
    <section v-if="!found.length" class="empty" role="status">
      <h2>{{ search ? 'No collections found' : 'No collections yet' }}</h2>
      <button v-if="search" class="button" @click="change('')">Clear search</button>
    </section>
  </div>
</template>

<style scoped>
.heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: clamp(22px, 3vw, 54px);
}
.more {
  display: flex;
  margin: 40px auto 0;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 20px;
  text-align: center;
  padding: clamp(48px, 12vh, 168px) 0;
}
</style>
