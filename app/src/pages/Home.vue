<script setup lang="ts">
import { useGallery } from '../composables/gallery'
import FeaturedGallery from '../components/FeaturedGallery.vue'
import HomeGallery from '../components/HomeGallery.vue'
import { defineAsyncComponent } from 'vue'

const Wallpapers = defineAsyncComponent(() => import('./Wallpapers.vue'))

const { home, library, selected, navigate, open } = useGallery()
</script>

<template>
  <template v-if="home">
    <FeaturedGallery
      :saved="library.saved"
      :previewing="!!selected"
      @collection="navigate('Collections', $event)"
      @toggle="library.toggle"
      @preview="open"
    />
    <HomeGallery
      :saved="library.saved"
      :recent="library.recent"
      @clear="library.clearHistory('recent')"
      @navigate="navigate"
      @toggle="library.toggle"
      @preview="open"
    />
  </template>
  <Wallpapers v-else />
</template>
