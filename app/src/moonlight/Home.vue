<script setup lang="ts">
import { creatorLinksEnabled } from './creatorLinksFlag'
import CreatorLinks from './CreatorLinks.vue'
import { computed } from 'vue'
import { ArrowUpRight, ArrowRight } from '@lucide/vue'
import { works, collections, byId } from './catalog'
import { snapshot } from '../snapshot'
import { recent, saved } from './state'
import { known } from './library'
import Deck from './Deck.vue'
import Grid from './Grid.vue'
import CollectionCard from './CollectionCard.vue'
const rows = computed(() => {
  const used = new Set<number>()
  function take(ids: number[], limit = 4) {
    const list = ids.filter((id) => !used.has(id) && known.has(id)).slice(0, limit)
    list.forEach((id) => used.add(id))
    return list.map(byId)
  }
  const history = take(recent.value)
  const favorites = take(saved.value)
  const latest = take(collections[0]?.members ?? [])
  const explore = take(snapshot.value.homeOrder.map((w) => w.id))
  return { history, favorites, latest, explore }
})
</script>
<template>
  <Deck />
  <div class="wrap further">
    <section v-if="works.length > 1 && rows.latest.length">
      <div class="spread">
        <h2>{{ collections.length > 1 ? 'New releases' : 'Explore the gallery' }}</h2>
        <RouterLink class="plain" to="/gallery">View all <ArrowUpRight /></RouterLink>
      </div>
      <Grid :items="rows.latest" compact />
    </section>
    <CreatorLinks v-if="creatorLinksEnabled" />
    <section v-if="rows.explore.length">
      <div class="spread">
        <h2>Explore the <em>gallery</em></h2>
        <RouterLink class="plain" to="/gallery">View all <ArrowUpRight /></RouterLink>
      </div>
      <Grid :items="rows.explore" compact />
    </section>
    <section v-if="collections.length">
      <div class="spread">
        <h2>{{ collections.length === 1 ? 'The collection' : 'Latest collections' }}</h2>
        <RouterLink class="plain" to="/collections">Collections <ArrowUpRight /></RouterLink>
      </div>
      <div class="series-row">
        <CollectionCard
          v-for="c in collections.slice(0, 2)"
          :key="c.id"
          condensed
          :collection="c"
        />
      </div>
    </section>
    <section v-if="rows.history.length">
      <div class="spread">
        <h2>Recently <em>viewed</em></h2>
        <RouterLink class="plain" to="/saved?view=recent">History <ArrowUpRight /></RouterLink>
      </div>
      <Grid :items="rows.history" compact />
    </section>
    <section v-if="rows.favorites.length">
      <div class="spread">
        <h2>Saved</h2>
        <RouterLink class="plain" to="/saved">Library <ArrowUpRight /></RouterLink>
      </div>
      <Grid :items="rows.favorites" compact />
    </section>
    <section v-if="!rows.explore.length && collections.length > 1">
      <RouterLink to="/gallery" class="button primary"
        >Explore the gallery <ArrowRight
      /></RouterLink>
    </section>
  </div>
</template>
<style scoped>
.further {
  padding-top: 12px;
  max-width: 1580px;
}
.further > section {
  padding-block: clamp(28px, 5vw, 76px);
  border-top: 1px solid var(--line);
}
.spread {
  margin-bottom: 26px;
}
.series-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(18px, 3vw, 54px);
}
@media (max-width: 850px) {
  .series-row {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 740px) {
  h2 {
    font-size: clamp(26px, 7vw, 34px);
  }
  .spread {
    gap: 4px;
    margin-bottom: 14px;
  }
  .plain {
    font-size: 13px;
    gap: 3px;
  }
  .further > section {
    padding-block: 22px 34px;
  }
}
</style>
