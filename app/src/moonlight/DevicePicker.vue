<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { RotateCcw, Scaling, X } from '@lucide/vue'
import MoonSelect from './MoonSelect.vue'
import { pixels, validSize, type Device } from './device'
import type { Dimensions } from './crop'

const props = defineProps<{ device: Device; output: Dimensions }>()
const root = ref<HTMLElement>()
const dialog = ref<HTMLDialogElement>()
const width = ref<number | string>('')
const height = ref<number | string>('')
const size = computed(() => ({ width: Number(width.value), height: Number(height.value) }))
const valid = computed(() => validSize(size.value))
const metadata = computed(() => {
  const { target, detail, value } = props.device.selected
  if (props.device.pending) return 'Loading device…'
  if (value === 'original') return detail
  if (!target) return value === 'auto' ? 'Suggested format' : 'Aspect ratio'
  return detail
})

async function openCustom(close: () => void) {
  close()
  const initial = props.device.custom ?? props.device.selected.target ?? props.output
  width.value = initial.width
  height.value = initial.height
  await nextTick()
  dialog.value?.showModal()
}
function restoreFocus() {
  root.value?.querySelector<HTMLButtonElement>('[data-act=device]')?.focus({ preventScroll: true })
}
function apply() {
  if (!valid.value) return
  props.device.choose('custom', size.value)
  dialog.value?.close()
}
function reset(close: () => void) {
  close()
  props.device.choose('auto')
}
</script>

<template>
  <div ref="root" class="device-row">
    <div class="caption">
      <span>Device</span><span>{{ metadata }}</span>
    </div>
    <MoonSelect
      :model-value="device.selected.value"
      :options="device.options"
      :recent="device.recent"
      label="Device"
      data-act="device"
      class="device-select"
      searchable
      sheet
      search-placeholder="Search devices"
      @update:model-value="device.choose($event)"
    >
      <template #footer="{ close, search }">
        <div class="device-footer">
          <div v-if="device.loading" role="status" class="catalog-status">Loading phones…</div>
          <div v-else-if="device.failed" role="status" class="spread catalog-status">
            Phone list unavailable
            <button class="plain" @click="device.retry">Retry</button>
          </div>
          <div class="device-actions">
            <button type="button" class="plain" data-act="custom-device" @click="openCustom(close)">
              <Scaling />Custom size
            </button>
            <button type="button" class="plain" data-act="device-ratios" @click="search('ratios')">
              Ratios
            </button>
            <button
              type="button"
              class="plain"
              data-act="reset-device"
              aria-label="Reset device"
              @click="reset(close)"
            >
              <RotateCcw />Reset
            </button>
          </div>
        </div>
      </template>
    </MoonSelect>
    <dialog ref="dialog" class="custom-device" aria-labelledby="custom-title" @close="restoreFocus">
      <form class="stack" novalidate @submit.prevent="apply">
        <div class="spread">
          <h2 id="custom-title">Custom size</h2>
          <button
            type="button"
            class="round"
            aria-label="Cancel custom size"
            @click="dialog?.close()"
          >
            <X />
          </button>
        </div>
        <div class="dimensions">
          <label
            >Width (px)
            <input
              v-model="width"
              name="width"
              type="number"
              step="1"
              min="1"
              max="16384"
              inputmode="numeric"
              required
              aria-describedby="size-hint"
            />
          </label>
          <label
            >Height (px)
            <input
              v-model="height"
              name="height"
              type="number"
              step="1"
              min="1"
              max="16384"
              inputmode="numeric"
              required
              aria-describedby="size-hint"
            />
          </label>
        </div>
        <p id="size-hint" aria-live="polite" :class="{ invalid: !valid }">
          {{
            valid
              ? 'Your JPG will fit this size without enlarging the original.'
              : 'Enter whole numbers from 1 to 16,384. The longer side can be up to three times the shorter side.'
          }}
        </p>
        <button class="button primary" type="submit" data-act="apply-device" :disabled="!valid">
          {{ valid ? 'Use ' + pixels(size) : 'Apply size' }}
        </button>
      </form>
    </dialog>
  </div>
</template>

<style scoped>
.device-row {
  min-width: 0;
  margin-bottom: 12px;
}
.caption,
.device-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.caption {
  font-size: 15px;
  font-weight: 620;
  margin-bottom: 7px;
}
.caption span + span,
.catalog-status {
  color: var(--faint);
  font-size: 14px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.device-select,
.device-footer {
  width: 100%;
}
.device-actions .plain {
  font-size: 14px;
  padding-inline: 8px;
  color: var(--text);
}
.device-actions .plain:hover,
.device-actions svg {
  color: var(--ink);
}
.device-actions svg {
  width: 17px;
}
.custom-device {
  width: min(440px, 92%);
  background: color-mix(in srgb, var(--light) 8%, var(--base));
}
.custom-device h2 {
  font-size: clamp(29px, 8vw, 36px);
}
.dimensions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.dimensions input {
  display: block;
  margin-top: 6px;
  width: 100%;
  font-variant-numeric: tabular-nums;
}
.custom-device p {
  font-size: 14px;
}
.invalid {
  color: var(--error);
}
@media (orientation: portrait), (max-width: 980px), (max-height: 740px) {
  .device-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 12px;
    align-items: center;
    margin-bottom: 5px;
  }
  .caption {
    margin: 0;
    font-size: 14px;
  }
  .caption span + span {
    display: none;
  }
  .device-select :deep(span) {
    white-space: normal;
    text-wrap: balance;
    line-height: 1.18;
  }
}
@media (max-height: 700px) {
  .device-row .device-select:focus-visible {
    outline-offset: -3px;
  }
  .device-row {
    grid-area: device;
    margin: 0;
  }
}
@media (max-width: 430px) {
  .device-actions svg {
    display: none;
  }
  .device-actions .plain {
    padding-inline: 5px;
  }
}
@media (max-height: 480px) {
  .custom-device {
    padding-block: 10px;
  }
  .custom-device .stack {
    gap: 8px;
  }
}
</style>
