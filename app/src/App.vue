<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import CatalogTools from './components/CatalogTools.vue'
import { defaults, results } from './filters'
import { ArrowUpRight, Grid2X2, Grid3X3, Sparkle, Heart, SearchX } from '@lucide/vue'
import FavoriteNotice from './components/FavoriteNotice.vue'
import NavigationRail from './components/NavigationRail.vue'
import SearchField from './components/SearchField.vue'
import HomeGallery from './components/HomeGallery.vue'
import FeaturedGallery from './components/FeaturedGallery.vue'
import WallpaperPreview from './components/WallpaperPreview.vue'
import MoonCard from './ui/MoonCard.vue'
import {useNavigation,slug} from './navigation'
import CollectionCover from './components/CollectionCover.vue'
import {volumes,searchVolumes} from './collections'
import { artworks } from './catalog'

const {criteria,apply,page,selected,collection,query,filter,searching,navigate,open,close}=useNavigation()
const saved = useLocalStorage<number[]>('ndv.saved',[])
const dense = useLocalStorage('ndv.dense',false)
const field = ref<InstanceType<typeof SearchField>>()
const term = computed(()=>query.value.trim().toLowerCase())
const home = computed(()=>page.value==='Home'&&!term.value&&filter.value==='All')
const recent = useLocalStorage<number[]>('ndv.recent',[])
watch(selected, item=>{
  if(item) recent.value=[item.id,...recent.value.filter(id=>id!==item.id)].slice(0,8)
},{immediate:true})
const collections = computed(()=>page.value==='Collections' && !collection.value)
const matching=computed(()=>searchVolumes(term.value))
const volume=computed(()=>volumes.find(v=>v.name===collection.value))
const bookmarks=useLocalStorage<string[]>('ndv.collections',[])
const pinned=computed(()=>matching.value.filter(v=>bookmarks.value.includes(v.name)))
function bookmark(name:string){
  bookmarks.value=bookmarks.value.includes(name)?bookmarks.value.filter(n=>n!==name):[...bookmarks.value,name]
}
const heading = computed(()=>collection.value ? 'Wallpapers' : collections.value ? 'Collections' : (term.value?'Search results':page.value==='Home'?'Explore':page.value))
const pool = computed(()=>artworks.filter(item=>
  (page.value!=='Favorites'||saved.value.includes(item.id)) &&
  term.value.split(/\s+/).every(word=>[item.name,item.theme,item.light,item.hair,...item.palette].join(' ').toLowerCase().includes(word))
))
const visible=computed(()=>results(pool.value,filter.value,criteria.value))
const viewerItems=computed(()=>{
  if(home.value)return artworks
  const related=volume.value?.related
  if(related?.some(a=>a.id===selected.value?.id))return related
  return visible.value
})
const notice = ref<InstanceType<typeof FavoriteNotice>>()
function toggle(id:number) {
  const prior = saved.value.indexOf(id)
  const added = prior === -1
  notice.value?.announce(artworks.find(w=>w.id===id)!.name, added, ()=>{
    if(saved.value.includes(id)!==added)return
    if(added) saved.value=saved.value.filter(n=>n!==id)
    else saved.value.splice(prior,0,id)
  })
  saved.value = saved.value.includes(id) ? saved.value.filter(n=>n!==id) : [...saved.value,id]
}
async function search(){
  searching.value=!searching.value
  if(query.value)query.value=''
  if(searching.value){
    window.scrollTo(0,0)
    await nextTick()
    field.value?.focus()
  }
}
</script>

<template>
  <NavigationRail :page="page" :searching="searching" :count="saved.length" @search="search" @navigate="navigate"/>
  <main>
    <div class="top" :class="{ searching }">
      <span class="eyebrow"><Sparkle/> {{ page==='Home'?'The gallery':page }}</span>
      <SearchField ref="field" v-model="query" :placeholder="collections?'Search collections…':collection?'Search in '+collection+'…':'Search wallpapers…'" @keydown.esc="searching=false"/>
    </div>
    <template v-if="home">
      <FeaturedGallery :saved="saved" :previewing="!!selected"
        @collection="navigate('Collections',$event)" @toggle="toggle" @preview="open"/>
      <HomeGallery :saved="saved" :recent="recent" @clear="recent=[]"
        @navigate="navigate" @toggle="toggle" @preview="open"/>
    </template>
    <section v-else :key="collection || page" class="library" aria-labelledby="heading">
      <a v-if="collection" class="crumb" href="#/collections" @click.exact.prevent="navigate('Collections')">← All collections</a>
      <CollectionCover v-if="volume" detail :volume="volume" :saved="bookmarks.includes(volume.name)" @save="bookmark(volume.name)"/>
      <nav class="pins" aria-label="Saved collections" v-if="page==='Favorites'&&pinned.length">
        <a v-for="v in pinned" :key="v.name" :href="'#/collections/'+slug(v.name)" @click.exact.prevent="navigate('Collections',v.name)">
          <img :src="v.cover.src" alt=""/>{{v.name}} <ArrowUpRight :size="16"/>
        </a>
      </nav>
      <div class="heading">
        <h2 id="heading">{{heading}}</h2>
        <span role="status" aria-live="polite" class="count" :key="collections ? matching.length : visible.length">{{collections ? matching.length : visible.length}}</span>
        <div class="rule"></div>
        <button v-if="!collections" class="icon" aria-label="Compact grid" :aria-pressed="dense" @click="dense=!dense">
          <Grid2X2 v-if="dense"/><Grid3X3 v-else/>
        </button>
      </div>
      <div v-if="collections&&!matching.length" class="empty" role="status"><SearchX/>No matching collections.<button class="primary" @click="query=''">Clear search</button></div>
      <div v-else-if="collections" class="volumes">
        <CollectionCover v-for="v in matching" :key="v.name" :volume="v" :saved="bookmarks.includes(v.name)" @open="navigate('Collections',v.name)"/>
      </div>
      <template v-else>
        <CatalogTools :pool="pool" :criteria="criteria" :tag="filter" :locked="!!collection" @apply="apply"/>
        <TransitionGroup tag="div" name="results" class="grid" :class="{dense}">
          <MoonCard catalog v-for="item in visible" :key="item.id" :item="item" :saved="saved.includes(item.id)" @open="open(item)" @toggle="toggle(item.id)"/>
        </TransitionGroup>
        <div v-if="!visible.length" class="empty" role="status">
          <template v-if="page==='Favorites'&&!saved.length"><Heart/> Tap the heart on a wallpaper to save it here.</template>
          <template v-else><SearchX/> No matching wallpapers. <button class="primary" @click="apply(collection || 'All',defaults(),true)">Show all</button></template>
        </div>
        <section v-if="volume && !term && volume.related.length" class="related" aria-labelledby="related">
          <div class="heading"><h2 id="related">You may also like</h2><div class="rule"></div></div>
          <div class="grid">
            <MoonCard v-for="item in volume.related" :key="item.id" :item="item" :saved="saved.includes(item.id)" @open="open(item)" @toggle="toggle(item.id)"/>
          </div>
        </section>
      </template>
    </section>
  </main>
  <FavoriteNotice ref="notice"/>
  <WallpaperPreview v-if="selected" :item="selected" :items="viewerItems" :saved="saved.includes(selected.id)" @toggle="toggle(selected.id)" @open="open" @close="close"/>
</template>
