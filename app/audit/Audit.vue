<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { frame } from '../src/fit'
import { drawCrop, encodeJpeg } from '../src/export'
import { artworks, type Wallpaper } from '../src/catalog'
import WallpaperPreview from '../src/components/WallpaperPreview.vue'
import { ArrowLeft, Check, TriangleAlert } from '@lucide/vue'

const rows = ref<{ name: string; status: string; ok: boolean }[]>([])
const sample = {
  ...artworks[0],
  src: '../' + artworks[0].src,
  variants: {
    ...artworks[0].variants,
    download: { ...artworks[0].variants.download, url: '../' + artworks[0].variants.download.url },
  },
}
const broken = { ...artworks[1], name: 'Offline sample', src: 'data:image/webp,invalid' }
const saved = ref<number[]>([])
const selected = ref<Wallpaper>()
async function decode(src: string) {
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}
onMounted(async () => {
  for (const item of artworks) {
    try {
      const img = await decode('../' + item.src)
      if (img.naturalWidth !== item.size.width || img.naturalHeight !== item.size.height)
        throw Error('Source size mismatch')
      const canvas = document.createElement('canvas')
      for (const height of [19.5, 20, 16, 18]) {
        for (const zoom of [1, 2.25]) {
          const crop = frame(item.size, 9 / height, zoom)
          drawCrop(canvas, img, crop)
          const jpg = await decode(encodeJpeg(canvas))
          if (jpg.naturalWidth !== crop.width || jpg.naturalHeight !== crop.height)
            throw Error('Crop size mismatch')
        }
      }
      rows.value.push({ name: item.name, status: 'WebP + 8 JPGs', ok: true })
    } catch (error) {
      rows.value.push({ name: item.name, status: String(error), ok: false })
    }
  }
})
</script>
<template>
  <main>
    <a href="../#/home"><ArrowLeft :size="16" /> Back to gallery</a>
    <div class="eyebrow">NeuroDreamsVerse · NDV-013</div>
    <h1>Release checks</h1>
    <p>
      Each original is decoded, cropped at four ratios and two zoom levels, then encoded as JPEG and
      checked against the expected dimensions. Files stay in memory.
    </p>
    <h2 role="status">
      {{ rows.filter((row) => row.ok).length }} of {{ artworks.length }} originals passed
    </h2>
    <div v-for="r in rows" :key="r.name" class="row">
      <Check v-if="r.ok" :size="16" /><TriangleAlert v-else :size="16" />{{ r.name
      }}<span>{{ r.status }}</span>
    </div>
    <h2>Image recovery</h2>
    <p>
      Open the preview and move to the next wallpaper. The offline sample should show Retry with no
      previous image underneath. Return to Moonveil to check recovery.
    </p>
    <button class="primary" @click="selected = sample">Test image failure</button>
    <WallpaperPreview
      v-if="selected"
      :item="selected"
      :items="[sample, broken]"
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
