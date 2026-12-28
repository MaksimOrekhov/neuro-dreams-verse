<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { audit } from './check'
import assets from '../src/content/holly-archer-v1.assets'
import { artworks, type Wallpaper } from '../src/staticCatalog'
import WallpaperPreview from '../src/components/WallpaperPreview.vue'
import { ArrowLeft, Check, TriangleAlert } from '@lucide/vue'

const rows = ref<{ name: string; status: string; ok: boolean }[]>([])
function relative(item: Wallpaper): Wallpaper {
  const { thumb, preview, download } = item.variants
  const local = (file: typeof thumb) => ({ ...file, url: '../' + file.url })
  return {
    ...item,
    src: local(preview).url,
    variants: { thumb: local(thumb), preview: local(preview), download: local(download) },
  }
}
const samples = artworks.map(relative)
const variants = assets['holly-archer']
const hd = relative({
  ...artworks[3],
  id: 10001,
  slug: 'holly-archer',
  name: 'Holly Archer',
  title: 'Holly Archer',
  alt: 'Auburn-haired elven archer wearing holly',
  portrait: '62% 30%',
  variants,
  src: variants.preview.url,
  size: { width: variants.download.width, height: variants.download.height },
})
const checks = samples.some((w) => w.variants.download.url === hd.variants.download.url)
  ? samples
  : [...samples, hd]
const sample = samples[0]
const broken = {
  ...samples[1],
  name: 'Offline sample',
  src: 'data:image/webp,invalid',
  variants: {
    ...samples[1].variants,
    thumb: { ...samples[1].variants.thumb, url: 'data:image/webp,invalid' },
  },
}
const saved = ref<number[]>([])
const selected = ref<Wallpaper>()
const manual = new URLSearchParams(location.search).has('sample')
onMounted(async () => {
  if (manual) {
    if (location.hash === '#holly-archer') selected.value = hd
    return
  }
  async function check(item: Wallpaper) {
    try {
      return { name: item.name, status: await audit(item), ok: true }
    } catch (error) {
      return { name: item.name, status: String(error), ok: false }
    }
  }
  // Overlap decoding with JPEG encoding without retaining the whole catalog
  // in memory. Report every result, including failures, in source order.
  for (let i = 0; i < checks.length; i += 2) {
    rows.value.push(...(await Promise.all(checks.slice(i, i + 2).map(check))))
  }
})
</script>
<template>
  <main>
    <a href="../#/home"><ArrowLeft :size="16" /> Back to gallery</a>
    <div class="eyebrow">NeuroDreamsVerse · NDV-018</div>
    <h1>Release checks</h1>
    <button class="primary" @click="selected = hd">Try Holly Archer</button>
    <p>1440 × 2176 WebP · 1004 × 2176 default crop. No upscaling.</p>
    <template v-if="!manual">
      <p>
        Checks format, dimensions, bytes and decoding for each variant. Compares eight decoded crops
        per work to clean source pixels and preview pixels. Lower mean absolute error (MAE) is
        better.
      </p>
      <h2 role="status">
        {{ rows.filter((row) => row.ok).length }} of {{ checks.length }} originals passed
      </h2>
      <div v-for="r in rows" :key="r.name" class="row">
        <Check v-if="r.ok" :size="16" /><TriangleAlert v-else :size="16" />{{ r.name
        }}<span>{{ r.status }}</span>
      </div>
    </template>
    <h2>Image recovery</h2>
    <p>
      Open the preview and move to the next wallpaper. The offline sample should show Retry with no
      previous image underneath. Return to Moonveil to check recovery.
    </p>
    <button class="primary" @click="selected = sample">Test image failure</button>
    <WallpaperPreview
      v-if="selected"
      :item="selected"
      :share-path="
        selected.id === hd.id ? '?sample#holly-archer' : '../#/wallpapers?art=' + selected.slug
      "
      :items="selected.id === hd.id ? [hd] : [sample, broken]"
      :saved="saved.includes(selected.id)"
      @toggle="
        saved = saved.includes(selected.id)
          ? saved.filter((id) => id !== selected!.id)
          : [...saved, selected.id]
      "
      @open="selected = $event"
      @close="selected = undefined"
    />
  </main>
</template>
<style scoped>
main {
  max-width: 720px;
  padding-block: 32px 64px;
}
a,
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
}
a {
  margin-bottom: 36px;
  color: var(--accent);
}
h1,
h2 {
  font: 550 clamp(38px, 6vw, 64px)/1 var(--serif);
  margin: 10px 0;
}
h2 {
  font-size: 30px;
  margin-top: 30px;
}
p,
.row span {
  color: var(--muted);
}
.row {
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
}
.row span {
  margin-left: auto;
  font-size: 12px;
}
.row svg {
  color: var(--success);
}
</style>
