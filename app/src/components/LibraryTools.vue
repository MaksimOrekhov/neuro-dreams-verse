<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import {
  Heart,
  History,
  Download,
  FolderPlus,
  Folder,
  Trash2,
  CheckCheck,
  MonitorSmartphone,
  FolderInput,
} from '@lucide/vue'
import type { Folder as Album } from '../library'
import type { Command } from '../account/model'
import type { FolderEdit } from '../libraryActions'
import MoonOverlay from '../ui/MoonOverlay.vue'

const props = defineProps<{
  account?: boolean
  temporary: boolean
  scope: string
  folders: Album[]
  ids: number[]
  hasHistory: boolean
}>()
const emit = defineEmits<{
  change: [scope: string]
  edit: [change: FolderEdit, message: string]
  remove: [ids: number[]]
  command: [command: Command, message: string]
  clear: []
}>()
const picked = defineModel<number[]>('picked', { required: true })
const selecting = defineModel<boolean>('selecting', { required: true })
const active = computed(() => props.folders.find((f) => f.id === props.scope))
const history = computed(() => ['recent', 'downloads'].includes(props.scope))
const tabs = [
  { key: '', name: 'Saved', icon: Heart },
  { key: 'recent', name: 'Recent', icon: History },
  { key: 'downloads', name: 'Downloads', icon: Download },
]
const sheet = useMediaQuery('(max-width:799px)')
const show = ref(false),
  renaming = ref(false),
  newName = ref('')
const invalid = (value: string) =>
  !value.trim() ||
  (!!props.account &&
    (['saved', 'all saved', 'recent', 'downloads'].includes(value.trim().toLowerCase()) ||
      value.includes('\0') ||
      new TextDecoder().decode(new TextEncoder().encode(value)) !== value))
function rename() {
  if (!active.value || invalid(newName.value)) return
  emit(
    'command',
    { type: 'renameFolder', folderId: active.value.id, name: newName.value.trim() },
    'Folder renamed',
  )
  renaming.value = false
}
const name = ref('')
const duplicate = computed(() =>
  props.folders.some((f) => f.name.toLowerCase() === name.value.trim().toLowerCase()),
)
const all = computed(
  () => props.ids.length > 0 && props.ids.every((id) => picked.value.includes(id)),
)
function done() {
  show.value = false
  selecting.value = false
  picked.value = []
}
watch(() => props.scope, done)
watch(show, () => (name.value = ''))
function create() {
  if (invalid(name.value) || duplicate.value) return
  const folder = { id: crypto.randomUUID(), name: name.value.trim(), ids: [...picked.value] }
  emit('edit', { kind: 'create', folder }, 'Folder created')
  done()
  emit('change', folder.id)
}
function update(folder: Album, add: boolean) {
  emit(
    'edit',
    { kind: add ? 'add' : 'remove', id: folder.id, ids: picked.value },
    add ? 'Added to folder' : 'Removed from folder',
  )
  done()
}
function discard() {
  emit('edit', { kind: 'delete', id: props.scope }, 'Folder deleted')
  emit('change', '')
}
</script>
<template>
  <div class="personal">
    <p v-if="account">
      <MonitorSmartphone :size="16" /> Favorites sync with your account. History stays here.
    </p>
    <p v-else-if="!temporary">
      <MonitorSmartphone :size="16" /> Saved only in this browser on this device.
    </p>
    <div class="tabs" role="group" aria-label="Library views">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        :aria-pressed="tab.key === (active ? '' : scope)"
        @click="emit('change', tab.key)"
      >
        <component :is="tab.icon" :size="16" />{{ tab.name }}
      </button>
    </div>
    <div v-if="history" class="line">
      <span>{{
        scope === 'recent' ? 'Recently viewed' : 'Download requests · Completion is not tracked'
      }}</span>
      <button v-if="hasHistory" @click="emit('clear')">Clear history</button>
    </div>
    <template v-else>
      <div class="line">
        <MoonOverlay
          v-model="show"
          :sheet="sheet"
          :title="picked.length ? 'Add to folder' : 'New folder'"
          description="Wallpapers stay in Favorites and can belong to several folders."
        >
          <template #trigger>
            <button class="create" :disabled="selecting && !picked.length">
              <FolderInput v-if="selecting" :size="18" /><FolderPlus v-else :size="18" />{{
                selecting ? 'Add to folder' : 'New folder'
              }}
            </button>
          </template>
          <div v-if="picked.length" class="targets">
            <button
              v-for="f in folders"
              :key="f.id"
              :disabled="picked.every((id) => f.ids.includes(id))"
              @click="update(f, true)"
            >
              <Folder :size="18" />{{ f.name }} · {{ f.ids.length }}
            </button>
          </div>
          <div v-if="account && active && picked.length" class="targets">
            <button
              v-for="f in folders.filter((item) => item.id !== scope)"
              :key="f.id"
              @click="
                () => {
                  emit(
                    'command',
                    { type: 'move', from: scope, to: f.id, ids: picked },
                    'Wallpapers moved',
                  )
                  done()
                }
              "
            >
              Move to {{ f.name }}
            </button>
          </div>
          <form @submit.prevent="create">
            <input
              v-model="name"
              maxlength="32"
              aria-label="Folder name"
              placeholder="Folder name"
              autocomplete="off"
            />
            <button class="primary" :disabled="invalid(name) || duplicate">Create</button>
          </form>
          <p v-if="name && invalid(name)" role="alert">Choose a different folder name.</p>
          <p v-if="duplicate" role="alert">This folder name is already in use.</p>
        </MoonOverlay>
        <MoonOverlay
          v-if="account && active && !selecting"
          v-model="renaming"
          :sheet="sheet"
          title="Rename folder"
          description="Choose a unique name up to 32 characters."
        >
          <template #trigger><button @click="newName = active.name">Rename</button></template>
          <form @submit.prevent="rename">
            <input v-model="newName" maxlength="32" aria-label="New folder name" /><button
              class="primary"
              :disabled="
                invalid(newName) ||
                folders.some((f) => f.name.toLowerCase() === newName.trim().toLowerCase())
              "
            >
              Save
            </button>
          </form>
        </MoonOverlay>
        <button
          v-if="active && !selecting"
          title="Delete folder and keep favorites"
          aria-label="Delete folder and keep favorites"
          @click="discard"
        >
          <Trash2 :size="17" />
        </button>
        <button v-if="ids.length || selecting" @click="selecting ? done() : (selecting = true)">
          <CheckCheck :size="17" />{{ selecting ? 'Cancel' : 'Select' }}
        </button>
      </div>
      <div v-if="folders.length && !selecting" class="folders" aria-label="Folders">
        <button :aria-pressed="!active" @click="emit('change', '')">All saved</button>
        <button
          v-for="f in folders"
          :key="f.id"
          :aria-pressed="scope === f.id"
          @click="emit('change', f.id)"
        >
          <Folder :size="15" />{{ f.name }} <small>{{ f.ids.length }}</small>
        </button>
      </div>
      <div v-if="selecting" class="line batch">
        <button @click="picked = all ? [] : [...ids]">
          {{ all ? 'Deselect all' : 'Select all' }}
        </button>
        <span role="status">{{ picked.length }} selected</span>
        <button
          :disabled="!picked.length"
          @click="active ? update(active, false) : (emit('remove', picked), done())"
        >
          {{ active ? 'Unfile' : 'Remove' }}
        </button>
      </div>
    </template>
  </div>
</template>
<style scoped>
.personal {
  margin-bottom: 14px;
}
.personal p,
.tabs,
.line,
.folders,
button,
form {
  display: flex;
  align-items: center;
  gap: 7px;
}
p,
.line {
  color: var(--muted);
  font-size: 13px;
}
p {
  margin: 0 0 18px;
}
button {
  color: var(--accent);
  font-weight: 550;
  font-size: 13px;
  min-height: 44px;
  justify-content: center;
}
.tabs {
  gap: 3px;
  border-radius: 26px;
  border: 1px solid var(--line);
  padding: 4px;
  background: var(--surface);
  max-width: 460px;
}
.tabs button {
  flex: 1;
  min-height: 40px;
  border-radius: 22px;
  color: var(--muted);
  transition: background var(--motion);
}
.tabs button[aria-pressed='true'] {
  color: var(--text);
  background: var(--raised);
  box-shadow: inset 0 0 0 1px var(--line);
}
.line {
  margin: 8px 0;
  min-height: 44px;
  flex-wrap: wrap;
}
.line button:last-child {
  margin-left: auto;
}
.line .create:only-child {
  margin-left: 0;
  padding: 0 14px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--pill);
}
.folders button {
  max-width: 100%;
  text-align: left;
}
.folders button svg {
  flex: none;
}
.folders {
  flex-wrap: wrap;
  gap: 8px;
  margin: 6px 0 20px;
}
.folders button,
.targets button {
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 24px;
  color: var(--text);
  overflow-wrap: anywhere;
  min-height: 40px;
}
.folders button[aria-pressed='true'] {
  color: var(--accent);
  background: #c9afff19;
  border-color: #cfb8ff70;
}
.batch {
  justify-content: space-between;
  padding: 0 12px;
  border-radius: 14px;
  background: var(--raised);
}
.batch button:last-child {
  color: var(--danger);
  margin: 0;
}
.targets button {
  width: 100%;
  margin-bottom: 10px;
  justify-content: flex-start;
}
input {
  min-width: 0;
  flex: 1;
  border: 1px solid var(--line);
  border-radius: 24px;
  padding: 0 14px;
  height: 46px;
  font-size: 16px;
}
input:focus {
  outline: 2px solid var(--accent);
}
form button {
  color: var(--canvas);
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
@media (max-width: 390px) {
  .tabs button {
    font-size: 12px;
    gap: 4px;
  }
  .line,
  .line button,
  p {
    font-size: 12px;
  }
}
@media (max-width: 350px) {
  .tabs button svg {
    display: none;
  }
}
</style>
