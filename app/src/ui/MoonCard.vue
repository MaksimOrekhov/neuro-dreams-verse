<script setup lang="ts">
import type { Wallpaper } from '../catalog'
import FavoriteButton from '../components/FavoriteButton.vue'
defineProps<{item:Wallpaper,saved:boolean}>()
defineEmits<{open:[],toggle:[]}>()
</script>
<template>
  <article>
    <button class="tile" :aria-label="item.name" @click="$emit('open')">
      <img :src="item.src" alt="" loading="lazy">
      <span><small class="eyebrow">{{item.theme}}</small>{{item.name}}</span>
    </button>
    <FavoriteButton :name="item.name" :saved="saved" @toggle="$emit('toggle')"/>
  </article>
</template>
