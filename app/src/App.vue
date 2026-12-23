<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { useLibraryStorage } from './storage'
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
import LibraryTools from './components/LibraryTools.vue'
import {matchingRequests,assign,without,removeSaved,record,scopedIds,type Folder,type RequestEntry} from './library'
import { artworks,type Wallpaper } from './catalog'

const {scope,switchScope,criteria,apply,page,selected,collection,query,filter,searching,navigate,open,close}=useNavigation()
const { saved, dense, compact, recent, collections: bookmarks, folders, requests, temporary, recovered, load } = useLibraryStorage()
useEventListener(window, 'storage', event => {
  if (event.key === null || event.key.startsWith('ndv.')) load()
})
const field = ref<InstanceType<typeof SearchField>>()
const term = computed(()=>query.value.trim().toLowerCase())
const home = computed(()=>page.value==='Home'&&!term.value&&filter.value==='All')
watch(selected, item=>{
  if(item) recent.value=[item.id,...recent.value.filter(id=>id!==item.id)].slice(0,8)
},{immediate:true})
const collections = computed(()=>page.value==='Collections' && !collection.value)
const matching=computed(()=>searchVolumes(term.value))
const volume=computed(()=>volumes.find(v=>v.name===collection.value))
const pinned=computed(()=>matching.value.filter(v=>bookmarks.value.includes(v.name)))
function bookmark(name:string){
  bookmarks.value=bookmarks.value.includes(name)?bookmarks.value.filter(n=>n!==name):[...bookmarks.value,name]
}
const heading = computed(()=>page.value==='Favorites'?'Favorites':collection.value ? 'Wallpapers' : collections.value ? 'Collections' : (term.value?'Search results':page.value==='Home'?'Explore':page.value))
const personal=computed(()=>page.value==='Favorites')
const folder=computed(()=>folders.value.find(f=>f.id===scope.value))
const view=computed(()=>folder.value?.id||(['recent','downloads'].includes(scope.value)?scope.value:''))
const picked=ref<number[]>([])
const selecting=ref(false)
const placeholder=computed(()=>{
  if(personal.value)return 'Search '+(folder.value?.name||(view.value==='recent'?'recent views':view.value==='downloads'?'download requests':'favorites'))+'…'
  return collections.value?'Search collections…':collection.value?'Search in '+collection.value+'…':'Search wallpapers…'
})
const ids=computed(()=>scopedIds(view.value,saved.value,recent.value,requests.value,folders.value))
const byId=new Map(artworks.map(a=>[a.id,a]))
const ordered=computed(()=>personal.value?ids.value.flatMap(id=>byId.get(id)??[]):artworks)
const pool=computed(()=>ordered.value.filter(item=>
  term.value.split(/\s+/).every(word=>[item.name,item.theme,item.light,item.hair,...item.palette].join(' ').toLowerCase().includes(word))
))
const visible = computed(() => view.value === 'downloads'
  ? pool.value
  : results(pool.value, filter.value, criteria.value))
const log = computed(() => matchingRequests(requests.value, visible.value))
const count = computed(() => {
  if (collections.value) return matching.value.length
  return view.value === 'downloads' ? log.value.length : visible.value.length
})
const emptyMessage=computed(()=>{
  if(view.value==='recent')return 'Open a wallpaper to see it here.'
  if(view.value==='downloads')return 'Your next JPG or WebP download request will appear here.'
  if(folder.value)return 'This folder is empty. Select wallpapers in All saved to add them here.'
  return 'Tap the heart on a wallpaper to save it here.'
})
watch([page,view,query,filter,criteria],()=>{
  selecting.value=false
  picked.value=[]
})
function request(id:number,format:RequestEntry['format'],size:{width:number,height:number}){
  requests.value=record(requests.value,id,format,size)
}
function edit(next:Folder[],message:string){
  const before=folders.value
  folders.value=next
  notice.value?.announce(message,null,()=>{folders.value=before})
}
function clearHistory(){
  if(view.value==='recent'){
    const prior=recent.value
    recent.value=[]
    notice.value?.announce('Recent views cleared',null,()=>{recent.value=assign(recent.value,prior).slice(0,8)})
  }else{
    const prior=requests.value
    requests.value=[]
    notice.value?.announce('History cleared',null,()=>{requests.value=[...requests.value,...prior].slice(0,100)})
  }
}
function remove(items:number[]){
  const before={saved:saved.value,folders:folders.value}
  const next=removeSaved(saved.value,folders.value,items)
  saved.value=next.saved
  folders.value=next.folders
  notice.value?.announce(items.length===1?byId.get(items[0])!.name:items.length+' wallpapers',false,()=>{
    saved.value=before.saved
    folders.value=before.folders
  })
}
function tile(item:Wallpaper){
  if(!selecting.value)return open(item)
  picked.value=picked.value.includes(item.id)?without(picked.value,[item.id]):[...picked.value,item.id]
}
const previewOrder=ref<Wallpaper[]>([])
watch(selected,(item,previous)=>{
  if(item&&!previous&&personal.value)previewOrder.value=[...visible.value]
},{immediate:true})
const viewerItems=computed(()=>{
  if(personal.value)return previewOrder.value
  if(home.value)return artworks
  const related=volume.value?.related
  if(related?.some(a=>a.id===selected.value?.id))return related
  return visible.value
})
const notice = ref<InstanceType<typeof FavoriteNotice>>()
function toggle(id:number) {
  if(saved.value.includes(id))return remove([id])
  saved.value=[...saved.value,id]
  notice.value?.announce(byId.get(id)!.name,true,()=>{saved.value=without(saved.value,[id])})
}
const rail=ref<InstanceType<typeof NavigationRail>>()
async function dismissSearch(){
  searching.value=false
  await nextTick()
  if(window.matchMedia('(max-width:799px)').matches)rail.value?.focusSearch()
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
  <NavigationRail ref="rail" v-model:compact="compact" :page="page" :searching="searching" :count="saved.length" @search="search" @navigate="navigate"/>
  <main>
    <div class="top" :class="{ searching }">
      <span class="eyebrow"><Sparkle/> {{ page==='Home'?'The gallery':page }}</span>
      <SearchField ref="field" v-model="query" :placeholder="placeholder" @keydown.esc="dismissSearch"/>
    </div>
    <p v-if="temporary || recovered" class="storage-note" role="status">
      {{ temporary ? 'Storage unavailable or incompatible. Changes are temporary and will be lost on reload.' : 'Library repaired. Original data is backed up in this browser.' }}
    </p>
    <template v-if="home">
      <FeaturedGallery :saved="saved" :previewing="!!selected"
        @collection="navigate('Collections',$event)" @toggle="toggle" @preview="open"/>
      <HomeGallery :saved="saved" :recent="recent" @clear="recent=[]"
        @navigate="navigate" @toggle="toggle" @preview="open"/>
    </template>
    <section v-else :key="collection || page" class="library" aria-labelledby="heading">
      <a v-if="collection" class="crumb" href="#/collections" @click.exact.prevent="navigate('Collections')">← All collections</a>
      <CollectionCover v-if="volume" detail :volume="volume" :saved="bookmarks.includes(volume.name)" @save="bookmark(volume.name)"/>
      <div class="heading">
        <component :is="collection ? 'h2' : 'h1'" id="heading">{{heading}}</component>
        <span role="status" aria-live="polite" class="count" :key="count">{{ count }}</span>
        <div class="rule"></div>
        <button v-if="!collections&&view!=='downloads'" class="icon" aria-label="Compact grid" :aria-pressed="dense" @click="dense=!dense">
          <Grid2X2 v-if="dense"/><Grid3X3 v-else/>
        </button>
      </div>
      <LibraryTools v-if="personal" :temporary="temporary" :scope="view" :folders="folders" :ids="visible.map(a=>a.id)" :has-history="!!ids.length"
        v-model:picked="picked" v-model:selecting="selecting" @change="switchScope" @remove="remove" @edit="edit" @clear="clearHistory"/>
      <nav class="pins" aria-label="Saved collections" v-if="personal&&!view&&pinned.length&&!selecting">
        <a v-for="v in pinned" :key="v.name" :href="'#/collections/'+slug(v.name)" @click.exact.prevent="navigate('Collections',v.name)">
          <img :src="v.cover.src" alt=""/>{{v.name}} <ArrowUpRight :size="16"/>
        </a>
      </nav>
      <div v-if="collections&&!matching.length" class="empty" role="status"><SearchX/>No matching collections.<button class="primary" @click="query=''">Clear search</button></div>
      <div v-else-if="collections" class="volumes">
        <CollectionCover v-for="v in matching" :key="v.name" :volume="v" :saved="bookmarks.includes(v.name)" @open="navigate('Collections',v.name)"/>
      </div>
      <template v-else>
        <div v-if="personal&&view==='downloads'" class="request-log">
          <button v-for="(r,i) in log" :key="r.time+'-'+i" @click="open(byId.get(r.id)!)">
            <img :src="byId.get(r.id)?.src" alt=""/>
            <span>{{byId.get(r.id)?.name}}<small>{{r.format}} · {{r.width}} × {{r.height}}</small></span>
            <time>{{new Date(r.time).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}}</time>
            <ArrowUpRight :size="16"/>
          </button>
        </div>
        <template v-else>
        <CatalogTools v-if="!personal||(!selecting&&ids.length)" :pool="pool" :criteria="criteria" :tag="filter" :locked="!!collection" @apply="apply"/>
        <!-- Replace the whole grid on library navigation so leaving cards cannot overlap the next view. -->
        <TransitionGroup :key="view" tag="div" name="results" class="grid" :class="{dense}">
          <MoonCard catalog v-for="item in visible" :key="item.id" :item="item" :saved="saved.includes(item.id)" @open="tile(item)" @toggle="toggle(item.id)" :selecting="selecting" :checked="picked.includes(item.id)" @request="request(item.id,'WebP',item.size)"/>
        </TransitionGroup>
        </template>
        <div v-if="!count" class="empty" role="status">
          <template v-if="personal&&!ids.length"><Heart/> {{emptyMessage}}
            <button v-if="folder" class="primary" @click="switchScope('')">All saved</button>
            <button v-else class="primary" @click="navigate('Wallpapers')">Browse wallpapers</button>
          </template>
          <template v-else><SearchX/> {{personal&&view==='downloads'?'No matching requests.':'No matching wallpapers.'}} <button class="primary" @click="apply(collection || 'All',defaults(),true)">Show all</button></template>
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
  <WallpaperPreview v-if="selected" :item="selected" :items="viewerItems" :saved="saved.includes(selected.id)" @request="(format,size)=>request(selected!.id,format,size)" @toggle="toggle(selected.id)" @open="open" @close="close"/>
</template>
