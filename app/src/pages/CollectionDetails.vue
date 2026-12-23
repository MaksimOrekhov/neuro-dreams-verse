<script setup lang="ts">
import { useGallery } from '../composables/gallery'
import GalleryHeading from '../components/GalleryHeading.vue'
import WallpaperGrid from '../components/WallpaperGrid.vue'
import CollectionCover from '../components/CollectionCover.vue'
import MoonCard from '../ui/MoonCard.vue'

const { volume, term, library, visible, navigate, open } = useGallery()
</script>

<template>
  <section v-if="volume" :key="volume.name" class="library" aria-labelledby="heading">
    <a class="crumb" href="#/collections" @click.exact.prevent="navigate('Collections')"
      >← All collections</a
    >
    <CollectionCover
      detail
      :volume="volume"
      :saved="library.bookmarks.includes(volume.name)"
      @save="library.bookmark(volume.name)"
    />
    <GalleryHeading grid secondary title="Wallpapers" :count="visible.length" />
    <WallpaperGrid />
    <section v-if="!term && volume.related.length" class="related" aria-labelledby="related">
      <div class="heading">
        <h2 id="related">You may also like</h2>
        <div class="rule"></div>
      </div>
      <div class="grid">
        <MoonCard
          v-for="item in volume.related"
          :key="item.id"
          :item="item"
          :saved="library.saved.includes(item.id)"
          @open="open(item)"
          @toggle="library.toggle(item.id)"
        />
      </div>
    </section>
  </section>
</template>
