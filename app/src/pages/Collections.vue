<script setup lang="ts">
import { SearchX } from '@lucide/vue'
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
    <div v-else class="volumes">
      <CollectionCover
        v-for="volume in matching"
        :key="volume.name"
        :volume="volume"
        :saved="library.bookmarks.includes(volume.name)"
        @open="navigate('Collections', volume.name)"
      />
    </div>
  </section>
</template>
