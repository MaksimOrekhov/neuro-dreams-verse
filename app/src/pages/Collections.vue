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
        :wide="snapshot.volumes.length === 1"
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
</style>
