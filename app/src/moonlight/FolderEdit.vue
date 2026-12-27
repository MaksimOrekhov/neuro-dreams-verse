<script setup lang="ts">
import { computed, ref, nextTick, watch } from 'vue'
import { useRouter } from 'vue-router'
import { X } from '@lucide/vue'
import { library, folderId, invalidName, type Folder } from './library'
import { announce } from './state'
const dialog = ref<HTMLDialogElement>()
const current = ref<Folder>()
const draft = ref('')
const deleting = ref(false)
const router = useRouter()
const name = computed(() => draft.value.trim())
const duplicate = computed(() =>
  library.folders.some(
    (f) => f.id !== current.value?.id && f.name.trim().toLowerCase() === name.value.toLowerCase(),
  ),
)
watch(
  () => router.currentRoute.value.fullPath,
  () => {
    dialog.value?.close()
    current.value = undefined
    draft.value = ''
    deleting.value = false
  },
)
async function show(f?: Folder, del = false) {
  const page = router.currentRoute.value
  current.value = f
  draft.value = f?.name || ''
  deleting.value = del
  await nextTick()
  if (page !== router.currentRoute.value) return
  dialog.value?.showModal()
  dialog.value?.querySelector('input')?.select()
}
watch(
  () => JSON.stringify([library.scopeKey, library.folders]),
  () => {
    if (!dialog.value?.open) return
    dialog.value.close()
    announce('Your library changed. Please select a folder again.')
  },
)
function submit() {
  const f = current.value
  if (f && !library.folders.some((x) => x.id === f.id)) {
    dialog.value?.close()
    return
  }
  if (deleting.value && f) {
    if (library.edit({ kind: 'delete', id: f.id }, 'Folder deleted'))
      void router.replace('/saved?view=folders')
  } else if (!duplicate.value && name.value && !invalidName(name.value)) {
    if (f) library.edit({ kind: 'rename', id: f.id, name: name.value }, 'Folder renamed')
    else if (
      library.edit(
        { kind: 'create', folder: { id: folderId(), name: name.value, ids: [] } },
        'Folder created',
      )
    ) {
      void router.push('/saved?view=folders')
    }
  } else return
  dialog.value?.close()
}
defineExpose({ show })
</script>
<template>
  <dialog ref="dialog" aria-labelledby="edit-title">
    <form class="stack" @submit.prevent="submit">
      <div class="spread">
        <h2 id="edit-title">
          {{ deleting ? 'Delete folder?' : current ? 'Rename folder' : 'New folder' }}
        </h2>
        <button class="round" type="button" aria-label="Close" @click="dialog?.close()">
          <X />
        </button>
      </div>
      <p v-if="deleting">Delete “{{ current?.name }}”? Your favorites will stay in Saved.</p>
      <template v-else
        ><label class="stack"
          >Folder name<input
            v-model="draft"
            autocomplete="off"
            name="folder"
            maxlength="32"
            required
        /></label>
        <p v-if="duplicate" role="alert">That name is already in use.</p>
        <p v-else-if="invalidName(name)" role="alert">Choose a different folder name.</p></template
      >
      <div class="actions">
        <button class="button" type="button" @click="dialog?.close()">Cancel</button
        ><button
          class="button primary"
          :disabled="
            !deleting && (!name || duplicate || invalidName(name) || name === current?.name)
          "
        >
          {{ deleting ? 'Delete' : current ? 'Rename' : 'Create' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.stack > p {
  overflow-wrap: anywhere;
}
.stack > .spread {
  flex-wrap: nowrap;
  gap: 8px;
}
.stack > .spread .round {
  flex: none;
}
@media (max-width: 390px) {
  #edit-title {
    font-size: clamp(26px, 8.6vw, 32px);
    line-height: 1.1;
  }
}
</style>
