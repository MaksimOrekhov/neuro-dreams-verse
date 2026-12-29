<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ellipsis,
  Maximize2,
  Smartphone,
  Sparkles,
  X,
} from '@lucide/vue'
import { artOrder, byId, collections, works, type Work } from './catalog'
import { previewLink, workLink } from './art'
import { avatarAvailable, avatarLink } from './avatarNavigation'
import { collectionLink, relatedTo } from './browse'
import { back, openFolders } from './state'
import { publicDocument } from './library'
import { usePanel } from './browsePanel'
import Title from './Title.vue'
import Heart from './Heart.vue'
import Grid from './Grid.vue'
import GalleryImage from './GalleryImage.vue'
import WorkDownload from './WorkDownload.vue'
import WorkFull from './WorkFull.vue'
import WorkExtras from './WorkExtras.vue'

defineOptions({ name: 'ArtworkDetails' })
const props = defineProps<{ work: Work }>()
const router = useRouter()
// Capture the source before opening the full-screen panel pushes a history entry.
const avatar = shallowRef<ReturnType<typeof avatarLink>>()
if (avatarAvailable()) {
  watch(
    () => props.work,
    (work) => {
      avatar.value = avatarLink(router, work)
    },
    { immediate: true },
  )
}
const viewer = ref<InstanceType<typeof WorkFull>>()
const mobile = useMediaQuery('(max-width: 740px), (pointer: coarse) and (max-height: 540px)')
const ready = ref(!publicDocument)
onMounted(() => {
  ready.value = true
})
const phone = computed(() => ready.value && mobile.value)
const { dialog, open, close, opened, drag } = usePanel('more')
const moreButton = ref<HTMLButtonElement>()
function showMore() {
  moreButton.value?.focus({ preventScroll: true })
  open()
}
function handoff() {
  // Restore focus before the clipboard fallback or the native share UI takes over.
  dialog.value?.close()
  moreButton.value?.focus({ preventScroll: true })
  close()
}
let folderPending = false
function requestFolder() {
  if (!opened.value) return openFolders([props.work.id])
  folderPending = true
  close()
}
function dismissed() {
  if (!document.querySelector('dialog[open]')) moreButton.value?.focus({ preventScroll: true })
  if (folderPending) openFolders([props.work.id])
  folderPending = false
}
watch(phone, (small) => {
  if (!small) close()
})
const parents = computed(() => collections.filter((c) => c.members.includes(props.work.id)))
const members = computed(() => Array.from(new Set(parents.value.flatMap((c) => c.members))))
const siblings = computed(() => members.value.filter((id) => id !== props.work.id).map(byId))
const related = computed(() => relatedTo([props.work], [...members.value, props.work.id]))
const order = computed(() => {
  const available = new Set(works.map((w) => w.id))
  return artOrder.value.includes(props.work.id)
    ? artOrder.value.filter((id) => available.has(id))
    : [...available]
})
const index = computed(() => order.value.indexOf(props.work.id))

function adjacent(offset: number) {
  const size = order.value.length
  return workLink(byId(order.value[(index.value + offset + size) % size]))
}
useEventListener('keydown', (e) => {
  if (
    order.value.length < 2 ||
    e.defaultPrevented ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    document.querySelector('dialog[open]') ||
    (e.target as HTMLElement)?.closest?.('input,textarea,select,[contenteditable]')
  )
    return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    void router.replace(adjacent(e.key === 'ArrowLeft' ? -1 : 1))
  }
})
</script>

<template>
  <div class="wrap work" :class="{ lengthy: work.title.length > 35 }">
    <div class="navigation">
      <button class="plain" @click="back('/gallery')"><ArrowLeft />Back</button>
      <div v-if="order.length > 1" class="inline">
        <RouterLink class="plain" replace :to="adjacent(-1)" aria-label="Previous artwork"
          ><ArrowLeft
        /></RouterLink>
        <span>{{ index + 1 }} / {{ order.length }}</span>
        <RouterLink class="plain" replace :to="adjacent(1)" aria-label="Next artwork"
          ><ArrowRight
        /></RouterLink>
      </div>
    </div>
    <div class="portrait" :style="{ '--ratio': work.width / work.height }">
      <GalleryImage :work="work" eager shared detail />
      <button
        :id="avatar ? 'work-full' : undefined"
        class="enlarge"
        :aria-label="'Enlarge ' + work.title"
        @click="viewer?.open()"
      >
        <span class="round"><Maximize2 /></span>
      </button>
    </div>
    <div class="info">
      <h1><Title :text="work.title" /></h1>
      <RouterLink v-for="c in parents" :key="c.id" class="series" :to="collectionLink(c)">
        {{ c.title }}<ArrowUpRight />
      </RouterLink>
      <div class="actions">
        <RouterLink
          id="work-preview"
          class="button primary"
          data-act="preview"
          :to="previewLink(work)"
          @click="artOrder = order"
          ><Smartphone />Preview</RouterLink
        >
        <WorkDownload :work="work" />
        <Heart :work="work" />
      </div>
      <RouterLink
        v-if="avatar"
        id="work-avatar"
        class="plain create-avatar"
        :to="avatar"
        data-act="avatar"
      >
        <Sparkles />Create avatar
      </RouterLink>
      <button
        v-if="!ready || phone"
        ref="moreButton"
        class="plain extra"
        aria-haspopup="dialog"
        data-act="more"
        @click="showMore"
      >
        <Ellipsis />More
      </button>
      <dialog
        ref="dialog"
        class="more"
        aria-label="More artwork options"
        @cancel.prevent="close"
        @close="dismissed"
      >
        <header class="spread" v-on="drag">
          <h2>More</h2>
          <button class="round" aria-label="Close more options" @click="close">
            <X />
          </button>
        </header>
        <div v-if="phone || opened" class="extra-menu">
          <WorkExtras :work="work" phone @folder="requestFolder" @close="handoff" />
        </div>
      </dialog>
      <div v-if="!phone && !opened" class="wide-extras">
        <WorkExtras :work="work" @folder="requestFolder" />
      </div>
    </div>
    <section v-if="siblings.length">
      <h2>More from this collection</h2>
      <Grid :items="siblings" />
    </section>
    <section v-if="related.length">
      <h2>Related artworks</h2>
      <Grid :items="related" />
    </section>
    <WorkFull ref="viewer" :work="work" :avatar="avatar" />
  </div>
</template>

<style scoped>
.create-avatar {
  color: var(--ink);
  margin-inline-end: var(--gap-fields);
}
.extra {
  display: none;
  min-width: 100px;
  color: var(--faint);
}
@media (max-width: 740px), (pointer: coarse) and (max-height: 540px) {
  .extra {
    display: inline-flex;
  }
  .wide-extras {
    display: none;
  }
}
.more {
  text-align: left;
  border-radius: 24px 24px 0 0;
  margin: auto auto 0;
  max-width: 100%;
  width: min(100%, 540px);
  padding-bottom: calc(20px + env(safe-area-inset-bottom));
}
.more header {
  touch-action: none;
}
.work {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: clamp(34px, 6.6vw, 128px);
  row-gap: 14px;
  align-items: center;
  padding-top: 0;
  max-width: 1780px;
}
.navigation,
section {
  grid-column: span 2;
}
.navigation {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--faint);
}
.navigation a {
  min-width: 44px;
}
.portrait {
  position: relative;
  justify-self: end;
  width: min(100%, (100svh - var(--nav) - 106px) * var(--ratio));
  aspect-ratio: var(--ratio);
  border-radius: 12px;
  box-shadow: 0 24px 60px #0006;
}
.picture,
.enlarge {
  position: absolute;
  inset: 0;
  border-radius: inherit;
}
.picture :deep(img) {
  object-fit: contain;
}
.enlarge {
  cursor: zoom-in;
}
.enlarge span {
  position: absolute;
  bottom: 15px;
  right: 15px;
}
.info {
  width: min(100%, 680px);
  justify-self: start;
  min-width: 0;
}
h1 {
  font-size: clamp(56px, 7vw, 96px);
  line-height: 0.98;
  max-width: 12ch;
}
.lengthy h1 {
  font-size: clamp(34px, 4.2vw, 64px);
  max-width: 25ch;
}
.series {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  font-weight: 550;
  font-size: clamp(16px, 1.3vw, 21px);
  margin-top: 12px;
  min-height: 44px;
  overflow-wrap: anywhere;
  width: fit-content;
}
.series:hover {
  text-decoration: underline;
  text-underline-offset: 5px;
}
.info .actions {
  display: flex;
  margin: clamp(16px, 3.2vh, 46px) 0 12px;
  justify-content: flex-start;
}
section {
  margin-top: clamp(48px, 6vw, 96px);
}
section h2 {
  margin-bottom: 28px;
}
@media (max-width: 980px) {
  .work {
    column-gap: 28px;
  }
  .info .actions {
    gap: 7px;
  }
  .actions .button {
    padding-inline: 13px;
    font-size: 14px;
  }
}
@media (max-width: 740px) and (orientation: portrait) {
  .work {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .navigation,
  section {
    width: 100%;
  }
  .portrait {
    width: min(100%, 44svh * var(--ratio));
  }
  .info {
    text-align: center;
    width: 100%;
  }
  h1,
  .lengthy h1 {
    font-size: clamp(36px, 10.4vw, 60px);
    max-width: 100%;
    margin-top: 5px;
  }
  .lengthy h1 {
    font-size: clamp(23px, 6.6vw, 30px);
  }
  .lengthy .portrait {
    width: min(100%, 33svh * var(--ratio));
  }
  .info .actions,
  .series {
    justify-content: center;
  }
  .series {
    margin: 0 auto;
    font-size: 15px;
  }
  .info .actions {
    margin: 8px auto 10px;
  }
}
@media (max-width: 740px) and (orientation: landscape) {
  .work {
    grid-template-columns: minmax(0, 0.82fr) minmax(0, 1fr);
    align-items: start;
    gap: 8px 20px;
  }
  .portrait {
    width: min(100%, (100svh - 68px) * var(--ratio));
  }
  h1,
  .lengthy h1 {
    font-size: clamp(28px, 5vw, 36px);
  }
  .series {
    margin-top: 0;
    font-size: 14px;
  }
  .info .actions {
    margin: 4px auto;
    gap: 4px;
  }
}
@media (max-width: 360px), (max-width: 740px) and (orientation: landscape) {
  .actions .button {
    padding-inline: 9px;
    gap: 6px;
  }
  .actions .button :deep(svg) {
    width: 17px;
  }
  .info .actions {
    gap: 6px;
  }
}
@media (max-width: 740px) and (max-height: 680px) and (orientation: portrait) {
  .work {
    gap: 6px;
  }
  .portrait {
    width: min(100%, 35svh * var(--ratio));
  }
  .lengthy .portrait {
    width: min(100%, 27svh * var(--ratio));
  }
}
@media (max-width: 640px) and (orientation: landscape) {
  .info .actions .button {
    padding-inline: 8px;
    font-size: 13px;
  }
  .info .actions :deep(.button svg) {
    display: none;
  }
  .info .actions {
    justify-content: flex-start;
  }
}
</style>
