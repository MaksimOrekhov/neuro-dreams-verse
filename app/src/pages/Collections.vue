<script setup lang="ts">
import { SearchX } from '@lucide/vue'
import { snapshot } from '../snapshot'
import { useGallery } from '../composables/gallery'
import GalleryHeading from '../components/GalleryHeading.vue'
import CollectionCover from '../components/CollectionCover.vue'

const { matching, library, query, navigate } = useGallery()
</script>

<template>
  <section class="library" aria-labelledby="heading">
    <GalleryHeading title="Collections" :count="matching.length" />
    <div v-if="!matching.length" class="empty" role="status">
      <SearchX />No matching collections.
      <button class="primary" @click="query = ''">Clear search</button>
    </div>
    <div v-else class="volumes" :class="{ single: snapshot.volumes.length === 1 }">
      <CollectionCover
        v-for="volume in matching"
        :key="volume.id"
        :volume="volume"
        :saved="library.bookmarks.includes(volume.id)"
        @open="navigate('Collections', volume.id)"
      />
    </div>
  </section>
</template>

<style scoped>
.single :deep(.cover) {
  grid-column: 1 / -1;
}
.single :deep(.cover a) {
  aspect-ratio: 1;
  padding: 7%;
}
@media (min-width: 660px) {
  .single :deep(.cover a) {
    aspect-ratio: 2.5;
    padding: 5%;
  }
  .single :deep(.cover .number) {
    left: 5%;
  }
}
</style>
