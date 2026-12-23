<script setup lang="ts">
import { useGallery } from '../composables/gallery'
import GalleryHeading from '../components/GalleryHeading.vue'
import WallpaperGrid from '../components/WallpaperGrid.vue'

const { term, page, visible } = useGallery()
</script>

<template>
  <section class="library" aria-labelledby="heading">
    <GalleryHeading
      grid
      :title="term ? 'Search results' : page === 'Home' ? 'Explore' : 'Wallpapers'"
      :count="visible.length"
    />
    <WallpaperGrid />
  </section>
</template>
