<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import {
  TabsRoot,
  TabsList,
  TabsTrigger,
  TabsContent,
  ToggleGroupRoot,
  ToggleGroupItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuContent,
  DropdownMenuItem,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
  TooltipPortal,
  TooltipContent,
  ToastProvider,
  ToastRoot,
  ToastTitle,
  ToastViewport,
  ToastClose,
} from 'reka-ui'
import {
  ArrowUpRight,
  ArrowLeft,
  Check,
  Heart,
  Layers,
  Ellipsis,
  Play,
  Sparkles,
  Copy,
  SearchX,
  X,
  AlertCircle,
  Info,
  Bookmark,
  Sun,
  Moon,
} from '@lucide/vue'
import MoonButton from '../src/ui/MoonButton.vue'
import MoonSelect from '../src/ui/MoonSelect.vue'
import MoonOverlay from '../src/ui/MoonOverlay.vue'
import MoonField from '../src/ui/MoonField.vue'
import MoonCard from '../src/ui/MoonCard.vue'
import WallpaperPreview from '../src/components/WallpaperPreview.vue'
import SearchField from '../src/components/SearchField.vue'
import { artworks, themes, type Wallpaper } from '../src/catalog'

const sections = ['Foundations', 'Controls', 'Gallery', 'Overlays', 'Feedback', 'Motion']
const active = ref(sections[0])
const id = (s: string) => s.toLowerCase()
function scrollSpy() {
  active.value =
    sections
      .filter(
        (s) => (document.getElementById(id(s))?.getBoundingClientRect().top ?? Infinity) < 120,
      )
      .at(-1) || sections[0]
  if (scrollY + innerHeight >= document.documentElement.scrollHeight - 4) active.value = 'Motion'
}
useEventListener(window, 'scroll', scrollSpy, { passive: true })
const palette = [
  'canvas',
  'surface',
  'raised',
  'accent',
  'text',
  'muted',
  'success',
  'warning',
  'danger',
]
const colors = ref<Record<string, string>>({})
onMounted(() => {
  const style = getComputedStyle(document.documentElement)
  for (const name of palette) colors.value[name] = style.getPropertyValue('--' + name).trim()
  scrollSpy()
})
const notice = ref(''),
  show = ref(false),
  sequence = ref(0)
function notify(message: string) {
  notice.value = message
  sequence.value++
  show.value = true
}
async function copy(name: string) {
  try {
    await navigator.clipboard.writeText(colors.value[name])
    notify('Copied ' + colors.value[name])
  } catch {
    notify('Color value: ' + colors.value[name])
  }
}
const works = artworks.map((a) => ({ ...a, src: '../' + a.src }))
const selected = ref<Wallpaper>()
const favorites = ref<number[]>([1])
function toggle(n: number) {
  const has = favorites.value.includes(n)
  favorites.value = has ? favorites.value.filter((i) => i !== n) : [...favorites.value, n]
  notify(has ? 'Removed from demo favorites' : 'Saved to demo favorites')
}
const query = ref(''),
  theme = ref('All'),
  sort = ref('Featured'),
  label = ref('L'),
  gallery = ref('Wallpapers')
const visible = computed(() => {
  const list = works.filter(
    (w) =>
      (theme.value === 'All' || theme.value === w.theme) &&
      (w.name + ' ' + w.theme).toLowerCase().includes(query.value.toLowerCase().trim()) &&
      (gallery.value !== 'Favorites' || favorites.value.includes(w.id)),
  )
  return sort.value === 'Name A–Z' ? list.sort((a, b) => a.name.localeCompare(b.name)) : list
})
const sheet = ref(false),
  pending = ref('All'),
  dialog = ref(false)
const retrying = ref(false),
  loaded = ref(false),
  motion = ref(0)
const reduced = usePreferredReducedMotion()
let timer: number
function retry() {
  retrying.value = true
  timer = window.setTimeout(() => {
    retrying.value = false
    loaded.value = true
  }, 900)
}
onUnmounted(() => window.clearTimeout(timer))
function locationToGallery() {
  location.hash = 'gallery'
}
function reset() {
  theme.value = 'All'
  query.value = ''
  gallery.value = 'Wallpapers'
}
</script>

<template>
  <ToastProvider :duration="3200">
    <div class="wrap">
      <header>
        <a href="../" class="brand"><img src="/logo.svg" alt="" />NeuroDreams<span>Verse</span></a>
        <a href="../" class="back"><ArrowLeft :size="16" /> Gallery</a>
      </header>
      <div class="cover">
        <div class="eyebrow"><Sparkles /> Design system &nbsp; / &nbsp; 01</div>
        <h1>Moonlight</h1>
        <p>Color, type and interaction for the NeuroDreamsVerse wallpaper gallery.</p>
        <a class="primary" href="#gallery">Try the gallery <ArrowUpRight /></a>
      </div>
    </div>
    <nav aria-label="Design system sections">
      <div class="wrap">
        <a
          v-for="name in sections"
          :key="name"
          :href="'#' + id(name)"
          :aria-current="active === name ? 'location' : undefined"
          >{{ name }}</a
        >
      </div>
    </nav>
    <div class="wrap">
      <section id="foundations">
        <h2><i>01</i> Foundations</h2>
        <h3>Color palette</h3>
        <p>Choose a swatch to copy its hex value.</p>
        <div class="palette">
          <button
            v-for="name in palette"
            :key="name"
            :aria-label="'Copy ' + name"
            @click="copy(name)"
          >
            <span :style="{ background: 'var(--' + name + ')' }"><Copy :size="15" /></span>
            {{ name }}<code>{{ colors[name] }}</code>
          </button>
        </div>
        <div class="pair">
          <div class="box">
            <div class="eyebrow">Display · Cormorant Garamond</div>
            <div class="specimen">Astral Veil</div>
            <code>500 / 600 · Titles and artwork names</code>
          </div>
          <div class="box">
            <div class="eyebrow">Interface · DM Sans</div>
            <h3>Find your next wallpaper</h3>
            <p>Save a favorite, adjust the crop and preview your lock screen.</p>
            <code>15 px · 400 / 500 / 650</code>
          </div>
          <div class="box">
            <div class="eyebrow">Spacing · 4 px base</div>
            <div class="scale">
              <div v-for="n in [1, 2, 3, 4, 6, 8, 12]" :key="n">
                <b :style="{ height: 'var(--space-' + n + ')' }"></b>{{ n * 4 }}
              </div>
            </div>
          </div>
          <div class="box">
            <div class="eyebrow">Shape</div>
            <div class="radii">
              <div
                v-for="n in ['radius', 'radius-xl', 'pill']"
                :key="n"
                :style="{ borderRadius: 'var(--' + n + ')' }"
              >
                {{ n === 'pill' ? 'Pill' : n === 'radius' ? 'Card' : 'Panel' }}
              </div>
            </div>
          </div>
        </div>
      </section>
      <section id="controls">
        <h2><i>02</i> Controls</h2>
        <div class="box">
          <div class="eyebrow">Actions</div>
          <div class="row">
            <MoonButton @click="selected = works[0]"
              >Preview <ArrowUpRight :size="17"
            /></MoonButton>
            <MoonButton variant="secondary" @click="toggle(0)"
              ><Heart :size="17" :fill="favorites.includes(0) ? 'currentColor' : 'none'" />{{
                favorites.includes(0) ? 'Saved' : 'Save'
              }}</MoonButton
            >
            <MoonButton variant="quiet" @click="selected = works[3]">View artwork</MoonButton>
            <MoonButton variant="danger" @click="dialog = true">Clear favorites</MoonButton>
          </div>
          <div class="row">
            <MoonButton busy>Saving</MoonButton><MoonButton disabled>Unavailable</MoonButton>
            <TooltipProvider :delay-duration="200"
              ><TooltipRoot
                ><TooltipTrigger
                  class="icon glass"
                  aria-label="About this demo"
                  @click="notify('Demo changes stay on this page')"
                  ><Info
                /></TooltipTrigger>
                <TooltipPortal
                  ><TooltipContent class="tip" :side-offset="8"
                    >Demo changes stay on this page.</TooltipContent
                  ></TooltipPortal
                >
              </TooltipRoot></TooltipProvider
            >
          </div>
        </div>
        <div class="pair">
          <div class="box">
            <div class="eyebrow">Text field · Validation</div>
            <MoonField
              v-model="label"
              label="Collection name"
              placeholder="Lunar garden"
              :error="label.trim().length < 3 ? 'Enter at least 3 characters.' : ''"
              hint="Name available in this demo."
            />
          </div>
          <div class="box">
            <div class="eyebrow">Text field · Disabled</div>
            <MoonField label="Library" model-value="NeuroDreamsVerse" disabled hint="Read only" />
          </div>
        </div>
      </section>
      <section id="gallery">
        <h2><i>03</i> Gallery</h2>
        <p>Try a search, open a preview or save a wallpaper. Your real favorites stay unchanged.</p>
        <TabsRoot v-model="gallery">
          <TabsList class="row tabs" aria-label="Gallery samples">
            <TabsTrigger
              v-for="name in ['Wallpapers', 'Collections', 'Favorites']"
              :key="name"
              :value="name"
              >{{ name }}</TabsTrigger
            >
          </TabsList>
          <TabsContent value="Collections" class="sets">
            <button
              v-for="name in themes"
              :key="name"
              @click="
                reset()
                theme = name
              "
            >
              <img
                v-for="work in works.filter((w) => w.theme === name)"
                :key="work.id"
                :src="work.src"
                alt=""
                loading="lazy"
              />
              <span>{{ name }} <ArrowUpRight /></span>
            </button>
          </TabsContent>
          <TabsContent v-for="name in ['Wallpapers', 'Favorites']" :key="name" :value="name">
            <div class="row tools">
              <SearchField v-model="query" />
              <MoonSelect
                v-model="sort"
                label="Sort artworks"
                :options="['Featured', 'Name A–Z']"
              />
              <DropdownMenuRoot
                ><DropdownMenuTrigger class="icon glass" aria-label="Gallery actions"
                  ><Ellipsis
                /></DropdownMenuTrigger>
                <DropdownMenuPortal
                  ><DropdownMenuContent class="moon-pop" align="end" :side-offset="6">
                    <DropdownMenuItem
                      class="moon-option"
                      @select="
                        reset()
                        sort = 'Featured'
                      "
                      >Reset filters</DropdownMenuItem
                    >
                    <DropdownMenuItem
                      class="moon-option"
                      @select="
                        gallery = 'Favorites'
                        theme = 'All'
                        query = ''
                      "
                      >Show saved</DropdownMenuItem
                    >
                  </DropdownMenuContent></DropdownMenuPortal
                >
              </DropdownMenuRoot>
            </div>
            <ToggleGroupRoot
              type="single"
              class="filters"
              aria-label="Theme"
              :model-value="theme"
              @update:model-value="
                (v) => {
                  if (v) theme = String(v)
                }
              "
            >
              <ToggleGroupItem v-for="tag in ['All', ...themes]" :key="tag" :value="tag">{{
                tag
              }}</ToggleGroupItem>
            </ToggleGroupRoot>
            <div class="grid">
              <MoonCard
                v-for="work in visible"
                :key="work.id"
                :item="work"
                :saved="favorites.includes(work.id)"
                @open="selected = work"
                @toggle="toggle(work.id)"
              />
            </div>
            <div v-if="!visible.length" class="empty">
              <SearchX />No matching wallpapers.<MoonButton variant="secondary" @click="reset"
                >Show all</MoonButton
              >
            </div>
          </TabsContent>
        </TabsRoot>
      </section>
      <section id="overlays">
        <h2><i>04</i> Overlays</h2>
        <div class="box">
          <div class="eyebrow">Dialog · Sheet · Toast</div>
          <div class="row">
            <MoonOverlay
              v-model="dialog"
              title="Clear favorites?"
              description="Only saved items in this demo will be removed."
            >
              <template #trigger><MoonButton variant="secondary">Open dialog</MoonButton></template>
              <div class="row">
                <MoonButton
                  variant="danger"
                  @click="
                    favorites = []
                    dialog = false
                    notify('Demo favorites cleared')
                  "
                  >Clear favorites</MoonButton
                ><MoonButton variant="quiet" @click="dialog = false">Cancel</MoonButton>
              </div>
            </MoonOverlay>
            <MoonOverlay
              v-model="sheet"
              sheet
              title="Filter by theme"
              description="Choose a theme to preview in the gallery."
            >
              <template #trigger
                ><MoonButton variant="secondary" @click="pending = theme"
                  >Bottom sheet</MoonButton
                ></template
              >
              <MoonSelect v-model="pending" label="Choose theme" :options="['All', ...themes]" />
              <div class="row">
                <MoonButton
                  @click="
                    reset()
                    theme = pending
                    sheet = false
                    locationToGallery()
                  "
                  >View wallpapers</MoonButton
                >
              </div>
            </MoonOverlay>
            <MoonButton variant="secondary" @click="notify('This is a sample notification')"
              >Show toast</MoonButton
            >
            <MoonButton @click="selected = works[2]"
              >Lock screen <ArrowUpRight :size="16"
            /></MoonButton>
          </div>
        </div>
      </section>
      <section id="feedback">
        <h2><i>05</i> Feedback</h2>
        <div class="pair">
          <div class="box">
            <div class="eyebrow">Loading · Skeleton</div>
            <div class="bones" aria-label="Loading wallpapers"><b v-for="i in 3" :key="i"></b></div>
          </div>
          <div class="box">
            <div class="eyebrow">Empty library</div>
            <div class="empty">
              <Bookmark />No favorites yet.<a href="#gallery" class="primary" @click="reset"
                >Browse wallpapers</a
              >
            </div>
          </div>
          <div class="box">
            <div class="eyebrow">Recovery · Simulated</div>
            <div class="empty" aria-live="polite">
              <template v-if="!loaded"
                ><AlertCircle color="var(--danger)" />Could not load wallpapers.<MoonButton
                  variant="secondary"
                  :busy="retrying"
                  @click="retry"
                  >{{ retrying ? 'Retrying' : 'Try again' }}</MoonButton
                ></template
              >
              <template v-else
                ><Check color="var(--success)" />Wallpapers loaded.<MoonButton
                  variant="quiet"
                  @click="loaded = false"
                  >Replay error</MoonButton
                ></template
              >
            </div>
          </div>
          <div class="box">
            <div class="eyebrow">Icons · Lucide</div>
            <div class="icons">
              <component
                :is="icon"
                v-for="(icon, i) in [
                  Heart,
                  Layers,
                  Bookmark,
                  SearchX,
                  Sun,
                  Moon,
                  Play,
                  Copy,
                  Sparkles,
                  ArrowUpRight,
                  Check,
                  X,
                ]"
                :key="i"
              />
            </div>
          </div>
        </div>
      </section>
      <section id="motion">
        <h2><i>06</i> Motion</h2>
        <div class="box">
          <div class="row">
            <MoonButton @click="motion++"><Play :size="16" /> Replay motion</MoonButton>
            <span>{{
              reduced === 'reduce' ? 'Reduced motion is on.' : 'The same easing at three speeds.'
            }}</span>
          </div>
          <div v-for="(ms, n) in { fast: 160, standard: 300, slow: 520 }" :key="n" class="run">
            <code>{{ n }} · {{ ms }} ms</code>
            <div><b :key="motion" :style="{ animationDuration: 'var(--' + n + ')' }"></b></div>
          </div>
        </div>
      </section>
      <footer><a class="back" href="#kit">Back to top ↑</a><a href="../">Open gallery ↗</a></footer>
    </div>
    <ToastRoot :key="sequence" v-model:open="show" class="toast"
      ><Check :size="18" /><ToastTitle>{{ notice }}</ToastTitle
      ><ToastClose class="icon" aria-label="Dismiss"><X /></ToastClose
    ></ToastRoot>
    <ToastViewport class="toasts" />
    <WallpaperPreview
      v-if="selected"
      :item="selected"
      :items="visible"
      :saved="favorites.includes(selected.id)"
      @toggle="toggle(selected.id)"
      @open="selected = $event"
      @close="selected = undefined"
    />
  </ToastProvider>
</template>
