<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { X, FolderPlus, Check } from '@lucide/vue'
import { pickFolders, folderSource, closeFolders, announce } from './state'
import { fileSaved, savedFolders, savedOrder } from './desktop/favorites'
import { library, folderId, invalidName, known } from './library'
const dialog = ref<HTMLDialogElement>()
const draft = ref('')
const chosen = ref<string[]>([])
const name = computed(() => draft.value.trim())
const duplicate = computed(
  () =>
    !!name.value &&
    library.folders.some((f) => f.name.trim().toLowerCase() === name.value.toLowerCase()),
)
watch(pickFolders, async (ids) => {
  chosen.value = []
  draft.value = ''
  if (!ids.length) {
    dialog.value?.close()
    return
  }
  await nextTick()
  if (pickFolders.value === ids) dialog.value?.showModal()
})
watch(
  () => JSON.stringify([library.scopeKey, savedFolders.value, library.saved, savedOrder.value]),
  () => {
    if (!dialog.value?.open) return
    dialog.value.close()
    closeFolders()
    announce('Your library changed. Please select a folder again.')
  },
)
function submit() {
  if (invalidName(name.value) || duplicate.value || (!name.value && !chosen.value.length)) return
  const ids = [...pickFolders.value]
  const folders = savedFolders.value
  const source = folders.find((f) => f.id === folderSource.value)
  if (
    !ids.length ||
    !ids.every((id) => (id < 0 ? savedOrder.value.includes(id) : known.has(id))) ||
    (folderSource.value && !ids.every((id) => source?.ids.includes(id))) ||
    chosen.value.some((id) => !folders.some((f) => f.id === id && id !== folderSource.value))
  ) {
    dialog.value?.close()
    announce('Folder unavailable. Nothing was moved.')
    return
  }
  const fresh = chosen.value.filter(
    (id) => source || ids.some((n) => !folders.find((f) => f.id === id)?.ids.includes(n)),
  )
  if (!fresh.length && !name.value) {
    dialog.value?.close()
    announce('Already in the selected folders')
    return
  }
  const ok = fileSaved(
    {
      ids: ids.reverse(),
      from: source?.id,
      to: fresh,
      create: name.value ? { id: folderId(), name: name.value } : undefined,
    },
    source ? 'Moved to folder' : 'Saved to folder',
  )
  dialog.value?.close()
  closeFolders(ok)
  if (!ok) announce('Unable to file these works. Check your account and try again.')
}
</script>
<template>
  <dialog ref="dialog" aria-labelledby="file-title" @close="closeFolders()">
    <form class="stack" @submit.prevent="submit">
      <div class="spread">
        <h2 id="file-title">
          {{ folderSource ? 'Move to' : 'Save to folders' }}
        </h2>
        <button class="round" type="button" aria-label="Close" @click="dialog?.close()">
          <X />
        </button>
      </div>
      <label
        v-for="f in savedFolders.filter((f) => f.id !== folderSource)"
        :key="f.id"
        class="choice"
        ><input v-model="chosen" type="checkbox" :value="f.id" />{{ f.name }}
        <small>{{ f.ids.length }}</small></label
      >
      <label class="stack"
        ><span class="inline"><FolderPlus /> New folder</span
        ><input
          v-model="draft"
          aria-label="Folder name"
          placeholder="Folder name"
          name="newFolder"
          maxlength="32"
          autocomplete="off"
      /></label>
      <p v-if="duplicate" role="alert">That name is already in use.</p>
      <p v-else-if="invalidName(name)" role="alert">Choose a different folder name.</p>
      <button
        class="button primary"
        :disabled="invalidName(name) || duplicate || (!name && !chosen.length)"
      >
        <Check /> {{ folderSource ? 'Move' : 'Save' }}
        {{ pickFolders.length === 1 ? 'artwork' : pickFolders.length + ' artworks' }}
      </button>
    </form>
  </dialog>
</template>

<style scoped>
.choice {
  overflow-wrap: anywhere;
}
@media (max-width: 390px) {
  .stack > .spread {
    flex-wrap: nowrap;
    gap: 8px;
  }
  #file-title {
    font-size: clamp(26px, 8.6vw, 32px);
    line-height: 1.1;
  }
  .stack > .spread .round {
    flex: none;
  }
}
</style>
