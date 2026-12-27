<script setup lang="ts" generic="T extends string | string[]">
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { ChevronDown } from '@lucide/vue'
import type { MoonMenuProps } from './moonOptions'
import MoonMenu from './MoonMenu.vue'

const props = defineProps<MoonMenuProps & { disabled?: boolean; placeholder?: string }>()
const value = defineModel<T>({ required: true })
const id = useId()
const trigger = ref<HTMLButtonElement>()
const host = shallowRef<Element>()
const expanded = ref(false)
const multiple = computed(() => Array.isArray(value.value))
const values = computed<string[]>(() => (Array.isArray(value.value) ? value.value : [value.value]))
const current = computed(() => props.options.find((item) => item.value === value.value))
const caption = computed(() => {
  if (multiple.value && values.value.length) return props.label + ' (' + values.value.length + ')'
  return current.value?.label ?? props.placeholder ?? props.label
})

function open() {
  const button = trigger.value
  if (!button || button.matches(':disabled')) return
  // A native modal makes everything outside it inert, including body-level portals.
  host.value = button.closest('dialog[open], .world') ?? document.body
  expanded.value = true
}
function close(restore = true) {
  expanded.value = false
  if (restore) nextTick(() => trigger.value?.focus({ preventScroll: true }))
}
function choose(option: string) {
  if (multiple.value) {
    const current = values.value
    value.value = (
      current.includes(option) ? current.filter((v) => v !== option) : [...current, option]
    ) as T
  } else {
    close()
    value.value = option as T
  }
}
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) close(false)
  },
)
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="moon-select"
    :class="{ 'moon-chosen': multiple ? values.length : current && current !== options[0] }"
    :disabled="disabled"
    :aria-label="caption.startsWith(label) ? caption : label + ', ' + caption"
    :title="caption"
    :aria-expanded="expanded"
    :aria-controls="expanded ? id : undefined"
    aria-haspopup="dialog"
    @click="expanded ? close() : open()"
    @keydown.down.prevent.stop="open"
    @keydown.up.prevent.stop="open"
  >
    <span>{{ caption }}</span>
    <ChevronDown aria-hidden="true" />
    <Teleport v-if="host && trigger" :to="host">
      <Transition name="moon" appear>
        <MoonMenu
          v-if="expanded"
          :id="id"
          :anchor="trigger"
          :label="label"
          :options="options"
          :selected="values"
          :multiple="multiple"
          :recent="recent"
          :searchable="searchable"
          :search-placeholder="searchPlaceholder"
          :sheet="sheet"
          @choose="choose"
          @close="close"
        >
          <template v-if="$slots.footer" #footer="{ search }"
            ><slot name="footer" :close="close" :search="search"
          /></template>
        </MoonMenu>
      </Transition>
    </Teleport>
  </button>
</template>

<style scoped>
.moon-select {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  max-width: 100%;
  height: 46px;
  padding-inline: var(--moon-inset, 14px);
  gap: var(--moon-gap, 10px);
  font: 560 15px/1.35 var(--type-interface);
  border: 1px solid var(--line);
  border-radius: var(--radius-button);
  color: var(--text);
  background: var(--surface-control);
  text-align: left;
}
.moon-select > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.moon-select > svg {
  color: var(--faint);
  width: 17px;
  height: 17px;
  transition:
    transform 230ms var(--ease),
    color 150ms;
}
.moon-select.moon-chosen {
  border-color: color-mix(in srgb, var(--ink) 44%, transparent);
  color: var(--ink);
}
@media (hover: hover) {
  .moon-select:enabled:hover {
    background-color: color-mix(in srgb, var(--ink) 9%, var(--surface));
    border-color: color-mix(in srgb, var(--ink) 65%, transparent);
  }
}
.moon-select:enabled:is(:active, :focus-visible, [aria-expanded='true']) {
  background-color: color-mix(in srgb, var(--ink) 13%, var(--surface));
  border-color: var(--ink);
}
.moon-select:enabled:is(:hover, :focus-visible, [aria-expanded='true']) > svg {
  color: var(--ink);
}
.moon-select[aria-expanded='true'] > svg {
  transform: rotate(180deg);
}
.moon-select:disabled {
  color: var(--faint);
  border-color: var(--line);
  opacity: 0.7;
}
@media (max-width: 799px) {
  .moon-select {
    height: 44px;
    font-size: 14px;
  }
}
</style>
