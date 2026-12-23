<script setup lang="ts">
import {ref} from 'vue'
import { Download, ImageOff, RotateCw, Eye } from '@lucide/vue'
import type { Wallpaper } from '../catalog'
import FavoriteButton from '../components/FavoriteButton.vue'
defineProps<{item:Wallpaper,saved:boolean,catalog?:boolean}>()
defineEmits<{open:[],toggle:[]}>()
const state=ref<'pending'|'ready'|'failed'>('pending')
const dimensions=ref('')
const attempt=ref(0)
function loaded(event:Event){
  const img=event.target as HTMLImageElement
  dimensions.value=img.naturalWidth+' × '+img.naturalHeight
  state.value='ready'
}
function retry(){
  state.value='pending'
  attempt.value++
}
</script>
<template>
  <article :class="{catalog}" :aria-busy="state==='pending'">
    <div v-if="state==='failed'" class="tile failed" role="status">
      <ImageOff/><span>Image unavailable</span>
      <button :aria-label="'Retry '+item.name" @click="retry"><RotateCw :size="14"/> Retry</button>
    </div>
    <button v-else class="tile" :class="{pending:state==='pending'}" :aria-label="item.name" :disabled="state!=='ready'" @click="$emit('open')">
      <img :src="item.src+(attempt?'?retry='+attempt:'')" alt="" loading="lazy" @load="loaded" @error="state='failed'">
      <span><small class="eyebrow">{{item.theme}}</small>{{item.name}}</span>
      <i v-if="catalog" class="glass" aria-hidden="true"><Eye :size="19"/></i>
    </button>
    <FavoriteButton :name="item.name" :saved="saved" @toggle="$emit('toggle')"/>
    <div v-if="catalog" class="file">
      <small>{{state==='ready'?dimensions:state==='failed'?'Unavailable':'Loading…'}}</small>
      <a v-if="state==='ready'" :href="item.src" :download="item.name+'.webp'" :title="'Download WebP · '+dimensions+' px'"
        :aria-label="'Download '+item.name+' · WebP · '+dimensions+' px'"><Download :size="17"/></a>
    </div>
  </article>
</template>
<style scoped>
.catalog {container-type:inline-size;border:1px solid var(--line)}
.catalog .tile {border-radius:0;aspect-ratio:.69}
.tile.pending {background:linear-gradient(100deg,#ffffff06,#ffffff15,#ffffff06);background-size:230% 100%;animation:loading 1.6s linear infinite}
.pending img,.pending span {opacity:0}
.tile img,.tile span {transition:opacity var(--motion),transform var(--slow) var(--ease)}
.tile i {position:absolute;top:10px;left:10px;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;opacity:0;transition:opacity var(--motion)}
.tile:focus-visible i,.tile:enabled:hover i {opacity:1}
.file,.file a,.failed button {display:flex;align-items:center}
.file {height:44px;justify-content:space-between;padding-left:12px;color:var(--muted);font-variant-numeric:tabular-nums}
.file a {height:100%;width:44px;justify-content:center;color:var(--text);border-radius:12px}
.file a:hover {color:var(--accent);background:#ffffff09}
.file a:focus-visible {outline-offset:-3px}
.tile.failed {display:flex;flex-direction:column;justify-content:center;align-items:center;gap:8px;text-align:center;color:var(--muted)}
.tile.failed span {position:static;background:none;font:13px 'DM Sans',sans-serif;padding:0}
.failed button {gap:5px;font-size:13px;min-height:40px;color:var(--accent)}
@container(max-width:145px){.file {padding:0;justify-content:center}.file small,.tile i,.tile.failed span {display:none}.file a{width:100%}.tile span{padding-inline:10px;font-size:19px}}
@keyframes loading {to{background-position:-230% 0}}
</style>
