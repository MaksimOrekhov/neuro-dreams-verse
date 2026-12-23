<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { ToggleGroupRoot, ToggleGroupItem } from 'reka-ui'
import { ArrowUpRight, Grid2X2, Grid3X3, Sparkle, Heart, SearchX } from '@lucide/vue'
import NavigationRail from './components/NavigationRail.vue'
import SearchField from './components/SearchField.vue'
import FeaturedGallery from './components/FeaturedGallery.vue'
import WallpaperPreview from './components/WallpaperPreview.vue'
import FavoriteButton from './components/FavoriteButton.vue'
import { artworks, themes, type Wallpaper } from './catalog'

const links = ['Home','Wallpapers','Collections','Favorites']
const readPage = () => links.find(name => location.hash==='#'+name) || 'Home'
const page = ref(readPage())
const saved = useLocalStorage<number[]>('ndv.saved',[])
const dense = useLocalStorage('ndv.dense',false)
const selected = ref<Wallpaper>()
const filter = ref('All')
const query = ref('')
const searching = ref(false)
const field = ref<InstanceType<typeof SearchField>>()
const term = computed(()=>query.value.trim().toLowerCase())
const collections = computed(()=>page.value==='Collections' && !term.value)
const heading = computed(()=>term.value?'Search results':page.value==='Home'?'Explore':page.value)
const visible = computed(()=>artworks.filter(item=>
  (page.value!=='Favorites'||saved.value.includes(item.id)) &&
  (filter.value==='All'||filter.value===item.theme) &&
  (item.name+' '+item.theme).toLowerCase().includes(term.value)
))
function toggle(id:number) {
  saved.value = saved.value.includes(id) ? saved.value.filter(n=>n!==id) : [...saved.value,id]
}
function navigate(name:string, tag='All') {
  page.value=name
  query.value=''
  filter.value=tag
  searching.value=false
  selected.value=undefined
  window.scrollTo(0,0)
}
useEventListener(window,'hashchange',()=>{
  if(readPage()!==page.value) navigate(readPage())
})
async function search(){
  searching.value=!searching.value
  query.value=''
  if(searching.value){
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
      <SearchField ref="field" v-model="query"/>
    </div>
    <FeaturedGallery v-if="page==='Home'&&!term" :saved="saved" :previewing="!!selected"
      @toggle="toggle" @preview="selected=$event"/>
    <section class="library" aria-labelledby="heading">
      <div class="heading">
        <h2 id="heading">{{heading}}</h2>
        <span class="count">{{collections ? themes.length : visible.length}}</span>
        <div class="rule"></div>
        <button v-if="!collections" class="icon" aria-label="Compact grid" :aria-pressed="dense" @click="dense=!dense">
          <Grid2X2 v-if="dense"/><Grid3X3 v-else/>
        </button>
      </div>
      <div v-if="collections" class="sets">
        <a v-for="tag in themes" :key="tag" href="#Wallpapers" @click="navigate('Wallpapers',tag)">
          <img v-for="item in artworks.filter(x=>x.theme===tag)" :key="item.id" :src="item.src" alt="">
          <span>{{tag}} <ArrowUpRight/></span>
        </a>
      </div>
      <template v-else>
        <ToggleGroupRoot type="single" :model-value="filter" @update:model-value="v=>{if(v)filter=String(v)}"
          aria-label="Filter by theme" class="filters">
          <ToggleGroupItem v-for="tag in ['All',...themes]" :key="tag" :value="tag">{{tag}}</ToggleGroupItem>
        </ToggleGroupRoot>
        <div class="grid" :class="{dense}">
          <article v-for="item in visible" :key="item.id">
            <button class="tile" :aria-label="item.name" @click="selected=item">
              <img :src="item.src" alt="" loading="lazy">
              <span><small class="eyebrow">{{item.theme}}</small>{{item.name}}</span>
            </button>
            <FavoriteButton :name="item.name" :saved="saved.includes(item.id)" @toggle="toggle(item.id)"/>
          </article>
        </div>
        <div v-if="!visible.length" class="empty" role="status">
          <template v-if="page==='Favorites'&&!saved.length"><Heart/> Tap the heart on a wallpaper to save it here.</template>
          <template v-else><SearchX/> No matching wallpapers. <button class="primary" @click="query='';filter='All'">Clear filters</button></template>
        </div>
      </template>
    </section>
  </main>
  <WallpaperPreview v-if="selected" :item="selected" @close="selected=undefined"/>
</template>
