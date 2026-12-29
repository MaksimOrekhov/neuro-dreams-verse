<script setup lang="ts">
defineOptions({ name: 'MoonMissing' })
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { works } from './catalog'
import { MoonStar, ArrowRight } from '@lucide/vue'
const route = useRoute()
const title = computed(() =>
  route.name === 'desktop'
    ? 'Desktop wallpapers are unavailable'
    : !works.length
      ? 'The gallery is empty'
      : route.name === 'work' || route.name === 'preview' || route.name === 'avatar'
        ? 'Artwork unavailable'
        : route.name === 'collection'
          ? 'Collection unavailable'
          : '404 · Page not found',
)
</script>
<template>
  <section class="blank">
    <MoonStar />
    <h1>{{ title }}</h1>
    <p>
      {{
        works.length
          ? 'This link may be out of date. Browse the works currently on view.'
          : 'The first release will appear here once it’s published.'
      }}
    </p>
    <RouterLink v-if="route.name === 'desktop'" class="button primary" to="/gallery"
      >Back to Gallery<ArrowRight
    /></RouterLink>
    <RouterLink v-else-if="works.length" class="button primary" to="/gallery"
      >Explore the gallery<ArrowRight
    /></RouterLink>
    <RouterLink v-else class="button" to="/saved">Open library</RouterLink>
  </section>
</template>
