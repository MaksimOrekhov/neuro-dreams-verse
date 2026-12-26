<script setup lang="ts">
import { useMediaEvents } from '../snapshot'
import { ref } from 'vue'
import { Check, Download, ImageOff, RotateCw, Eye } from '@lucide/vue'
import type { Wallpaper } from '../catalog'
import { useOriginal } from '../composables/original'
import FavoriteButton from '../components/FavoriteButton.vue'
const mediaEvents = useMediaEvents()
const props = defineProps<{
  item: Wallpaper
  saved: boolean
  catalog?: boolean
  selecting?: boolean
  checked?: boolean
}>()
const emit = defineEmits<{ open: []; toggle: []; request: [] }>()
const { pending, error, downloadOriginal } = useOriginal(
  () => props.item,
  () => emit('request'),
)
const state = ref<'pending' | 'ready' | 'failed'>('pending')
const dimensions = ref('')
const attempt = ref(0)
function loaded() {
  dimensions.value = props.item.size.width + ' × ' + props.item.size.height
  state.value = 'ready'
}
function retry() {
  state.value = 'pending'
  attempt.value++
}
</script>
<template>
  <article :class="{ catalog }" :aria-busy="state === 'pending'">
    <div v-if="state === 'failed'" class="tile failed" role="status">
      <ImageOff /><span class="tile-error">Image unavailable</span>
      <button :aria-label="'Retry ' + item.name" @click="retry">
        <RotateCw :size="14" /> Retry
      </button>
    </div>
    <button
      v-show="state !== 'failed'"
      class="tile"
      :class="{ pending: state === 'pending' }"
      :aria-pressed="selecting ? checked : undefined"
      :aria-label="(selecting ? 'Select ' : '') + item.theme + ' ' + item.name"
      :disabled="state !== 'ready'"
      @click="$emit('open')"
    >
      <img
        :key="attempt"
        :src="
          item.variants.thumb.url +
          (attempt && !item.variants.thumb.url.startsWith('/media/v1/') ? '?retry=' + attempt : '')
        "
        :alt="item.alt"
        loading="lazy"
        v-bind="mediaEvents"
        @load="loaded"
        @error="state = 'failed'"
      />
      <span class="tile-caption" :class="{ extended: item.name.length > 14 }"
        ><small class="eyebrow">{{ item.theme }}</small
        ><b class="tile-title">{{ ' ' + item.name }}</b></span
      >
      <b v-if="selecting" class="mark"><Check v-if="checked" :size="18" /></b>
      <i v-else-if="catalog" class="glass" aria-hidden="true"><Eye :size="19" /></i>
    </button>
    <FavoriteButton v-if="!selecting" :name="item.name" :saved="saved" @toggle="$emit('toggle')" />
    <div v-if="catalog" class="file">
      <small v-if="error" role="status">Retry WebP</small>
      <small v-else>{{
        state === 'ready' ? dimensions : state === 'failed' ? 'Unavailable' : 'Loading…'
      }}</small>
      <a
        v-if="!selecting && state === 'ready'"
        :href="item.variants.download.url"
        :download="item.name + '.webp'"
        :title="'Download WebP · ' + dimensions + ' px · ' + item.variants.download.bytes + ' B'"
        :aria-label="
          (error ? 'Retry download ' : 'Download ') +
          item.name +
          ' · WebP · ' +
          dimensions +
          ' px · ' +
          item.variants.download.bytes +
          ' B'
        "
        :aria-busy="pending"
        @click.prevent="downloadOriginal"
        ><RotateCw v-if="error" :size="17" /><Download v-else :size="17"
      /></a>
    </div>
  </article>
</template>
<style scoped>
.mark {
  position: absolute;
  right: 9px;
  top: 9px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid white;
  display: grid;
  place-items: center;
  background: #100b2088;
}
.tile[aria-pressed='true'] .mark {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--canvas);
}
article:has(.tile[aria-pressed='true']) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.catalog {
  container-type: inline-size;
  border: 1px solid var(--line);
}
.catalog .tile {
  border-radius: 0;
  aspect-ratio: 0.69;
}
.tile.pending {
  background: linear-gradient(100deg, #ffffff06, #ffffff15, #ffffff06);
  background-size: 230% 100%;
  animation: loading 1.6s linear infinite;
}
.pending img,
.pending .tile-caption {
  opacity: 0;
}
.tile img,
.tile-caption {
  transition:
    opacity var(--motion),
    transform var(--slow) var(--ease);
}
.tile i {
  position: absolute;
  top: 10px;
  left: 10px;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  opacity: 0;
  transition: opacity var(--motion);
}
.tile:focus-visible i,
.tile:enabled:hover i {
  opacity: 1;
}
.file,
.file a,
.failed button {
  display: flex;
  align-items: center;
}
.file {
  height: 44px;
  justify-content: space-between;
  padding-left: 12px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.file a {
  height: 100%;
  width: 44px;
  justify-content: center;
  color: var(--text);
  border-radius: 12px;
}
.file a:hover {
  color: var(--accent);
  background: #ffffff09;
}
.file a:focus-visible {
  outline-offset: -3px;
}
.tile.failed {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 8px;
  text-align: center;
  color: var(--muted);
}
.tile-error {
  font:
    13px 'DM Sans',
    sans-serif;
}
.failed button {
  gap: 5px;
  font-size: 13px;
  min-height: 40px;
  color: var(--accent);
}
@container (max-width:145px) {
  .file {
    padding: 0;
    justify-content: center;
  }
  .file small,
  .tile i,
  .tile-error {
    display: none;
  }
  .file a {
    width: 100%;
  }
  .tile-caption {
    padding-inline: 10px;
    font-size: 19px;
  }
}
@keyframes loading {
  to {
    background-position: -230% 0;
  }
}
</style>
