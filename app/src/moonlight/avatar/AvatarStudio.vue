<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { ArrowLeft, RotateCcw } from '@lucide/vue'
import { loadVariant } from '../../export'
import { checkDownload } from '../../mediaLimits'
import { works, type Work } from '../catalog'
import { useAvatarNavigation } from '../avatarNavigation'
import { grade } from '../lighting'
import { sessionHistory } from './model'
import { releaseFrames } from './paint'
import StudioEditor from './StudioEditor.vue'
import AvatarProof from './AvatarProof.vue'
import ArtworkPicker from './ArtworkPicker.vue'
import StudioSky from './StudioSky.vue'

const props = defineProps<{ work: Work }>()
const { preview, change, leave, edit, showPreview, destination, finish } = useAvatarNavigation()
const picker = ref<InstanceType<typeof ArtworkPicker>>()
const history = computed(() => reactive(sessionHistory(props.work, works)))
const palette = computed(() => {
  const [night, light, ink] = grade(props.work)
  return [ink, light, night]
})
const image = shallowRef<HTMLImageElement>()
const error = ref('')
const attempt = ref(0)
function failed() {
  error.value = 'The canvas is unavailable. Close other tabs and try again.'
}
watch(
  [() => props.work, attempt],
  async ([work], _, onCleanup) => {
    const controller = new AbortController()
    image.value = undefined
    error.value = ''
    onCleanup(() => {
      controller.abort()
      image.value?.removeAttribute('src')
      releaseFrames()
    })
    try {
      checkDownload(work.size, work.slug)
      const result = await loadVariant(work.variants.download, controller.signal)
      if (controller.signal.aborted || !works.includes(work)) result.removeAttribute('src')
      else image.value = result
    } catch {
      if (!controller.signal.aborted)
        error.value = 'Couldn’t load the original artwork. Check your connection and try again.'
    }
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(() => history.value.end())
// A dialog restored by reload has no native opening element to refocus.
function restoreTrigger(event: Event) {
  if (document.activeElement !== document.body && document.activeElement?.id !== 'content') return
  const root = event.currentTarget as HTMLElement
  const buttons = root.querySelectorAll<HTMLButtonElement>(
    preview.value ? '.proof .stage button' : '.source,.compact-change',
  )
  Array.from(buttons)
    .reverse()
    .find((button) => button.offsetWidth > 0)
    ?.focus({ preventScroll: true })
}
useEventListener('keydown', (e) => {
  if (e.defaultPrevented || document.querySelector('dialog[open]')) return
  if (e.key === 'Escape') {
    e.preventDefault()
    if (preview.value) edit()
    else leave()
  } else if (
    !preview.value &&
    (e.ctrlKey || e.metaKey) &&
    ['z', 'y'].includes(e.key.toLowerCase())
  ) {
    e.preventDefault()
    if (e.shiftKey || e.key.toLowerCase() === 'y') history.value.redo()
    else history.value.undo()
  }
})
</script>
<template>
  <div class="avatar-studio" @close.capture="restoreTrigger">
    <StudioSky :src="work.src" />
    <template v-if="image && !error">
      <AvatarProof
        v-if="preview"
        :key="'proof-' + work.slug"
        :scene="{ work, history, image, palette }"
        :destination="destination"
        @edit="edit"
        @finish="finish"
        @failed="failed"
      />
      <StudioEditor
        v-else
        :key="work.slug"
        :scene="{ work, history, image, palette }"
        @leave="leave"
        @select="picker?.open()"
        @preview="showPreview"
        @failed="failed"
      />
    </template>
    <div v-else class="waiting">
      <h1>Avatar <em>Studio</em></h1>
      <p role="status">{{ error || 'Loading ' + work.title + '…' }}</p>
      <button v-if="error" class="button primary" @click="attempt++"><RotateCcw />Try again</button>
      <button class="plain" @click="leave"><ArrowLeft />Back to artwork</button>
    </div>
    <ArtworkPicker ref="picker" :current="work" @choose="change" />
  </div>
</template>

<style src="./studio.css"></style>
<style scoped>
.waiting {
  display: grid;
  place-items: center;
  align-content: center;
  min-height: 84svh;
  gap: 16px;
  padding: 24px;
  text-align: center;
}
</style>
