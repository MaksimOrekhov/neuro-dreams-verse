<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { snapshot } from '../snapshot'
import { affected } from './journal'
import { describe, explanation, reserved } from './model'
import { refusals } from './outcome'
import type { Account } from './session'

const { sync } = defineProps<{ sync: NonNullable<Account['sync']> }>()
const emit = defineEmits<{ close: [] }>()
const head = computed(() => sync.journal.queue[0])
const reasons = { ...explanation, ...refusals }
const dependencies = computed(() => affected(sync.journal.queue).slice(1))
const correction = ref('')
const discard = ref<HTMLDialogElement>()
const discardLabel = computed(() =>
  dependencies.value.length
    ? 'Discard ' + (dependencies.value.length + 1) + ' changes'
    : sync.blocked && Object.hasOwn(refusals, sync.blocked)
      ? 'Discard change'
      : 'Keep account version',
)
// A second tab can resolve the head or enqueue new dependent operations
// while the confirmation is visible. Never confirm a different selection.
watch(
  () => head.value?.operationId,
  () => emit('close'),
)
watch(
  () => dependencies.value.map((e) => e.operationId).join(','),
  () => discard.value?.close(),
)

const folderName = (id: string) =>
  sync.base.folders.find((f) => f.id === id)?.name ?? 'Unavailable folder'
const details = computed(() => {
  const c = head.value?.command
  if (!c) return ''
  if ('ids' in c && c.ids?.length) {
    const saved = new Set(sync.base.saved)
    return (
      c.ids
        .slice(0, 3)
        .map(
          (id) =>
            (snapshot.value.byId.get(id)?.name ?? 'Unavailable wallpaper') +
            (saved.has(id) ? ' · Saved' : ' · Not saved'),
        )
        .join(', ') + (c.ids.length > 3 ? ' and ' + (c.ids.length - 3) + ' more' : '')
    )
  }
  if ('releaseId' in c)
    return sync.base.bookmarks.includes(c.releaseId)
      ? 'Collection currently saved'
      : 'Collection currently not saved'
  return ''
})
function resolve(useMine: boolean, name?: string) {
  discard.value?.close()
  void sync.resolve(useMine, name)
  emit('close')
}
</script>
<template>
  <template v-if="sync.blocked && head">
    <h2>Review changes</h2>
    <p role="status">{{ reasons[sync.blocked] }}</p>
    <h3>{{ describe[head.command.type] }}</h3>
    <p v-if="head.command.type === 'move'">
      {{ folderName(head.command.from) }} → {{ folderName(head.command.to) }}
    </p>
    <p v-if="details">{{ details }}</p>
    <p v-if="'name' in head.command">Proposed name · {{ head.command.name }}</p>
    <p v-if="'folderId' in head.command && head.command.type !== 'createFolder'">
      Account folder · {{ folderName(head.command.folderId) }}
    </p>
    <template v-if="dependencies.length">
      <strong
        >Discarding this also removes {{ dependencies.length }} dependent
        {{ dependencies.length === 1 ? 'change' : 'changes' }}</strong
      >
      <ul>
        <li v-for="e in dependencies" :key="e.operationId">
          {{ describe[e.command.type] }} {{ 'name' in e.command ? e.command.name : '' }}
          {{
            'ids' in e.command
              ? e.command.ids
                  ?.slice(0, 3)
                  .map((id) => snapshot.byId.get(id)?.name ?? 'Unavailable wallpaper')
                  .join(', ')
              : ''
          }}
        </li>
      </ul>
    </template>
    <form
      v-if="'name' in head.command && ['NAME_TAKEN', 'INVALID'].includes(sync.blocked)"
      class="stack"
      @submit.prevent="resolve(true, correction.trim())"
    >
      <label class="stack"
        >New folder name<input v-model="correction" maxlength="32" required
      /></label>
      <button
        class="button primary"
        :disabled="
          !sync.confirmed ||
          !correction.trim() ||
          reserved(correction) ||
          correction.trim() === head.command.name
        "
      >
        Edit and retry
      </button>
    </form>
    <p v-if="!sync.confirmed">Reconnect to resolve this change.</p>
    <div class="actions">
      <button
        v-if="sync.blocked === 'STALE_REVISION'"
        class="button primary"
        :disabled="!sync.confirmed"
        @click="resolve(true)"
      >
        Apply my change
      </button>
      <button class="button" :disabled="!sync.confirmed" @click="discard?.showModal()">
        {{ discardLabel }}
      </button>
      <button class="plain" @click="emit('close')">Decide later</button>
    </div>
    <dialog ref="discard" aria-labelledby="discard-title">
      <div class="stack">
        <h2 id="discard-title">{{ discardLabel }}?</h2>
        <p>
          Discard “{{ describe[head.command.type] }}”{{
            dependencies.length ? ' and its dependent changes' : ''
          }}
          on this device. Your account library will stay unchanged.
        </p>
        <div class="actions">
          <button class="button" autofocus @click="discard?.close()">Cancel</button>
          <button class="button primary" :disabled="!sync.confirmed" @click="resolve(false)">
            Discard
          </button>
        </div>
      </div>
    </dialog>
  </template>
</template>
<style scoped>
ul {
  margin: 0;
  padding-inline-start: 20px;
}
.actions {
  justify-content: flex-start;
}
</style>
