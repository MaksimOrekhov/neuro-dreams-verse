<script setup lang="ts">
import { Smartphone, Download } from '@lucide/vue'
import { useMediaEvents } from '../snapshot'
import type { RequestEntry } from '../library'
import { downloadOriginal } from './state'
import { byId, type Work, artOrder } from './catalog'
import { workLink, previewLink } from './art'
const props = defineProps<{ items: Work[]; rows: RequestEntry[] }>()
const mediaEvents = useMediaEvents()
function remember() {
  artOrder.value = props.items.map((w) => w.id)
}
</script>
<template>
  <p>Download requests on this device. Your browser manages the files.</p>
  <article v-for="(row, i) in rows" :key="row.time + '-' + i">
    <RouterLink :id="'request-' + row.time + '-' + i" :to="workLink(byId(row.id))" @click="remember"
      ><img :src="byId(row.id).thumb" loading="lazy" alt="" v-bind="mediaEvents" />
      <div>
        <h3>{{ byId(row.id).title }}</h3>
        <p>{{ row.format }} · {{ row.width }} × {{ row.height }}</p>
        <time :datetime="new Date(row.time).toISOString()">{{
          new Date(row.time).toLocaleString('en-GB')
        }}</time>
      </div></RouterLink
    >
    <RouterLink
      v-if="row.format === 'JPG'"
      :to="previewLink(byId(row.id))"
      class="round"
      aria-label="Open preview"
      @click="remember"
      ><Smartphone
    /></RouterLink>
    <button
      v-else
      class="round"
      aria-label="Request original again"
      @click="downloadOriginal(byId(row.id))"
    >
      <Download />
    </button>
  </article>
</template>
<style scoped>
article,
a:not(.round) {
  display: flex;
  align-items: center;
  gap: clamp(10px, 2vw, 24px);
}
article {
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
  padding-block: 18px;
}
a:not(.round) {
  min-width: 0;
  overflow-wrap: anywhere;
}
h3 {
  font-size: clamp(21px, 2.4vw, 36px);
}
img {
  width: clamp(50px, 12vw, 90px);
  border-radius: 4px 12px;
}
time,
p {
  font-size: 14px;
  color: var(--faint);
}
.round {
  flex: none;
}
</style>
