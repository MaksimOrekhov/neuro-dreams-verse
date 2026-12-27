<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { FocusScope } from 'reka-ui'
import { Search, X } from '@lucide/vue'
import { groupOptions, type MoonMenuProps } from './moonOptions'
import { useMoonPosition } from './moonPosition'
import MoonOptions from './MoonOptions.vue'

const props = defineProps<
  MoonMenuProps & {
    id: string
    anchor: HTMLButtonElement
    multiple: boolean
    selected: string[]
  }
>()
const emit = defineEmits<{ choose: [value: string]; close: [restore: boolean] }>()
const panel = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const floating = useMoonPosition(
  props.anchor,
  panel,
  !!props.searchable,
  !!props.sheet,
  (restore) => emit('close', restore),
)
const query = ref('')
const groups = computed(() => groupOptions(props.options, query.value, props.recent))
const available = computed(() =>
  groups.value.flatMap((group) => group.items).filter((item) => !item.disabled),
)
const active = ref<string>()
const activeId = computed(() =>
  active.value === undefined ? undefined : props.id + '-option-' + encodeURIComponent(active.value),
)

function highlight() {
  const match = !query.value && available.value.find((item) => props.selected.includes(item.value))
  active.value = (match || available.value[0])?.value
}
function reveal() {
  if (!activeId.value) return
  const row = document.getElementById(activeId.value)
  const list = document.getElementById(props.id + '-list')
  if (!row || !list) return
  const delta = row.offsetTop - list.scrollTop
  if (delta < 0) list.scrollTop = row.offsetTop
  else if (delta + row.offsetHeight > list.clientHeight)
    list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
}
watch(groups, () => {
  highlight()
  nextTick(reveal)
})
highlight()
async function search(term: string) {
  query.value = term
  await nextTick()
  const list = document.getElementById(props.id + '-list')
  const target = floating.value && input.value ? input.value : list
  target?.focus({ preventScroll: true })
  if (list) list.scrollTop = 0
  reveal()
}
useResizeObserver(panel, () => {
  if (panel.value?.hasAttribute('data-short')) reveal()
})
onMounted(() => search(''))
function pick(value: string) {
  active.value = value
  emit('choose', value)
}
function clear() {
  query.value = ''
  input.value?.focus({ preventScroll: true })
}
let prefix = ''
let last = 0
function navigate(event: KeyboardEvent) {
  const { key } = event
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
  const rows = available.value
  if (!rows.length) return
  const current = rows.findIndex((item) => item.value === active.value)
  const editing = event.target === input.value
  let next = current
  if (key === 'ArrowDown') next++
  else if (key === 'ArrowUp') next--
  else if (key === 'Enter' || (!editing && key === ' ')) {
    if (active.value !== undefined) pick(active.value)
  } else if (editing) return
  else if (key === 'Home') next = 0
  else if (key === 'End') next = rows.length - 1
  else if (key === 'PageDown') next = Math.min(rows.length - 1, current + 5)
  else if (key === 'PageUp') next = Math.max(0, current - 5)
  else if (key.length === 1) {
    if (performance.now() - last > 650) prefix = ''
    prefix += key.toLowerCase()
    last = performance.now()
    const match = rows.findIndex((item) => item.label.toLowerCase().startsWith(prefix))
    if (match >= 0) next = match
  } else return
  event.preventDefault()
  active.value = rows[(next + rows.length) % rows.length]?.value
  nextTick(reveal)
}
function keyboard(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close', true)
  } else if (event.key === 'Tab' && floating.value) {
    const stops = panel.value?.querySelectorAll('button:enabled,input,[tabindex="0"]')
    if (stops && event.target === stops[event.shiftKey ? 0 : stops.length - 1]) {
      props.anchor.focus({ preventScroll: true })
      emit('close', false)
    }
  }
}
</script>

<template>
  <div class="moon-layer" @keydown.stop="keyboard">
    <div v-if="!floating" class="moon-overlay" aria-hidden="true" @click="emit('close', true)" />
    <FocusScope
      as-child
      :loop="!floating"
      :trapped="!floating"
      @mount-auto-focus.prevent
      @unmount-auto-focus.prevent
    >
      <div
        :id="id"
        ref="panel"
        class="moon-popup"
        role="dialog"
        :aria-modal="!floating || undefined"
        :aria-label="label"
      >
        <div v-if="searchable || !floating" class="moon-head">
          <div v-if="searchable" class="moon-search">
            <Search aria-hidden="true" />
            <input
              ref="input"
              v-model="query"
              type="text"
              inputmode="search"
              autocomplete="off"
              spellcheck="false"
              role="combobox"
              aria-expanded="true"
              aria-autocomplete="list"
              :aria-controls="id + '-list'"
              :aria-activedescendant="activeId"
              :aria-label="searchPlaceholder || 'Search ' + label"
              :placeholder="searchPlaceholder || 'Search ' + label"
              @keydown="navigate"
            />
            <button
              v-if="query"
              type="button"
              class="plain"
              aria-label="Clear search"
              @click="clear"
            >
              <X />
            </button>
          </div>
          <strong v-else>{{ label }}</strong>
          <button
            v-if="!floating"
            type="button"
            class="plain"
            :aria-label="'Close ' + label"
            @click="emit('close', true)"
          >
            <X />
          </button>
        </div>
        <MoonOptions
          :id="id"
          :groups="groups"
          :label="label"
          :selected="selected"
          :multiple="multiple"
          :active="active"
          :active-id="activeId"
          :tabindex="searchable && floating ? -1 : 0"
          @choose="pick"
          @keydown="navigate"
        />
        <span v-if="searchable" class="visually-hidden" role="status"
          >{{ available.length }} results</span
        >
        <div v-if="$slots.footer" class="moon-foot"><slot name="footer" :search="search" /></div>
      </div>
    </FocusScope>
  </div>
</template>

<style scoped>
.moon-layer {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 180;
}
.moon-overlay {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  background: #02040bbe;
  touch-action: none;
}
:global(body:has(.moon-overlay)) {
  overflow: hidden;
}
.moon-popup {
  pointer-events: auto;
  position: fixed;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text);
  background: color-mix(in srgb, var(--ink) 4%, var(--surface));
  border-radius: var(--radius-dialog);
  box-shadow:
    0 16px 38px #0009,
    0 4px 12px #01030966;
  padding: 6px;
  transform-origin: 28% top;
  caret-color: var(--ink);
  text-align: left;
}
.moon-popup[data-side='top'] {
  transform-origin: 28% bottom;
}
.moon-popup[data-side='sheet'] {
  border-radius: 22px 22px 0 0;
  padding: 8px max(10px, env(safe-area-inset-right)) max(8px, env(safe-area-inset-bottom))
    max(10px, env(safe-area-inset-left));
}
.moon-head,
.moon-search,
.moon-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.moon-head {
  justify-content: space-between;
  padding: 2px 2px 8px;
}
.moon-head strong {
  margin-left: 12px;
}
.moon-head button {
  flex: 0 0 44px;
  height: 44px;
}
.moon-head button:focus-visible,
.moon-foot :deep(button:focus-visible) {
  outline-offset: -3px;
  border-radius: 9px;
}
.moon-search {
  flex: 1;
  background: var(--surface-input);
  border-radius: var(--radius-button);
  min-width: 0;
  padding-left: 12px;
}
.moon-search:focus-within {
  box-shadow: 0 0 0 2px var(--ink);
}
.moon-search > svg {
  color: var(--faint);
  width: 18px;
}
.moon-search input[type='text'] {
  flex: 1;
  background: none;
  border: none;
  outline: none;
  height: 44px;
  padding: 0 4px;
}
.moon-foot {
  margin-top: 5px;
  border-top: 1px solid var(--line);
  padding: 4px 8px 0;
  justify-content: space-between;
}
/* The on-screen keyboard can leave just 140px in landscape. The list
   retains a full tap target. Footer actions return with the viewport. */
.moon-popup[data-short] {
  padding-top: 3px;
}
.moon-popup[data-short] .moon-head {
  padding-block: 0 3px;
}
.moon-popup[data-short] .moon-foot {
  display: none;
}
.moon-enter-active,
.moon-leave-active {
  transition: opacity 115ms ease-out;
}
.moon-enter-active .moon-popup,
.moon-leave-active .moon-popup {
  transition: transform 165ms var(--ease);
}
.moon-leave-active :is(.moon-popup, .moon-overlay) {
  pointer-events: none;
}
.moon-enter-from,
.moon-leave-to {
  opacity: 0;
}
:is(.moon-enter-from, .moon-leave-to) .moon-popup {
  transform: scale(0.976) translateY(-4px);
}
:is(.moon-enter-from, .moon-leave-to) .moon-popup[data-side='top'] {
  transform: scale(0.976) translateY(4px);
}
:is(.moon-enter-from, .moon-leave-to) .moon-popup[data-side='sheet'] {
  transform: translateY(20px);
}
</style>
