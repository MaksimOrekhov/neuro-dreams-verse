<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import {
  UserRound,
  CloudCheck,
  CloudOff,
  ChevronRight,
  Settings2,
  LogOut,
  Eye,
  EyeOff,
  RefreshCw,
  CloudAlert,
  Layers3,
  ShieldCheck,
  ArrowLeft,
} from '@lucide/vue'
import MoonOverlay from '../ui/MoonOverlay.vue'
import { snapshot } from '../snapshot'
import { describe, explanation } from './model'
import type { Account } from './session'
const props = defineProps<{ account: Account; compact: boolean }>()
const a = props.account
const sheet = useMediaQuery('(max-width:799px)')
const screens = {
  login: ['Sign in', 'Access your favorites and folders on this local gallery.'],
  register: ['Create account', 'Use a unique password. Local accounts have no password recovery.'],
  menu: ['Your account', 'Manage your library and signed-in devices.'],
  settings: ['Account settings', 'This account is available only on your local server.'],
  merge: ['Your library', 'Compare both libraries before sharing anything.'],
  conflict: ['Review changes', 'Sync paused to protect newer changes.'],
  logout: ['Sign out?', 'Your guest library will be available again.'],
  all: ['Sign out everywhere?', 'This ends every session for this account, including this device.'],
  check: ['Checking session', 'Private changes wait until we can confirm your account.'],
}
type Screen = keyof typeof screens
const screen = ref<Screen>('login'),
  open = ref(false)
const username = ref(''),
  password = ref(''),
  confirm = ref(''),
  visible = ref(false),
  validation = ref('')
const sync = computed(() => a.sync),
  name = computed(() => a.session.viewer?.username)
const initial = computed(() => name.value?.slice(0, 2).toUpperCase())
const label = computed(() =>
  sync.value ? 'Account · ' + name.value : a.guestMode ? 'Sign in' : a.status,
)
const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')
const pending = computed(() => sync.value?.queue.length ?? 0)
const head = computed(() => sync.value?.queue[0])
const details = computed(() => {
  const c = head.value?.command
  if (!c) return ''
  if ('ids' in c && c.ids?.length) {
    const saved = new Set(sync.value?.base.saved)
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
    return sync.value?.base.bookmarks.includes(c.releaseId)
      ? 'Collection currently saved'
      : 'Collection currently not saved'
  return ''
})
const online = computed(() => a.status === 'Synced')
const registering = computed(() => screen.value === 'register')
const counts = computed(() => [
  { title: 'On this device', data: a.guest },
  { title: 'In your account', data: sync.value?.base },
])
const canReview = computed(
  () =>
    !!(a.guest.saved.length + a.guest.folders.length + a.guest.bookmarks.length) &&
    !pending.value &&
    sync.value?.ready,
)
function reset() {
  password.value = ''
  confirm.value = ''
  visible.value = false
  validation.value = ''
}
function show(view: Screen) {
  reset()
  a.error = ''
  screen.value = view
  open.value = true
}
function home() {
  show(a.offer ? 'merge' : sync.value ? 'menu' : a.guestMode ? 'login' : 'check')
}
watch(
  () => a.offer,
  (v) => {
    if (v) {
      screen.value = 'merge'
      open.value = true
    }
  },
  { immediate: true },
)
watch(
  () => sync.value?.owner,
  () => {
    if (open.value && !a.working) {
      open.value = false
      reset()
    }
  },
)
watch(open, (v) => {
  if (!v) {
    reset()
    a.cancel()
    a.error = ''
  }
})
watch(
  () => a.status,
  () => {
    if (open.value && screen.value === 'check' && a.guestMode) screen.value = 'login'
  },
)
async function submit() {
  if (a.working) return
  if (!/^[a-zA-Z0-9_]{3,32}$/.test(username.value)) {
    validation.value = 'Use 3–32 letters (A–Z), digits or underscores.'
    return
  }
  if (password.value.length < 15 || new TextEncoder().encode(password.value).length > 256) {
    validation.value = 'Use 15–128 characters, up to 256 bytes.'
    return
  }
  if (registering.value && confirm.value !== password.value) {
    validation.value = 'Passwords do not match.'
    return
  }
  const body = { username: username.value, password: password.value }
  reset()
  if (registering.value) {
    await a.change({ action: 'register', body })
    if (a.error.startsWith('Request accepted')) screen.value = 'login'
    return
  }
  await a.change({ action: 'login', body })
  if (!a.error) {
    username.value = ''
    open.value = false
  }
}
async function decide(merge: boolean) {
  await a.decide(merge)
  if (!a.offer) open.value = false
}
async function logout() {
  await a.change({ action: screen.value === 'all' ? 'logoutAll' : 'logout' })
  if (!a.sync) open.value = false
}
</script>
<template>
  <MoonOverlay
    v-model="open"
    :title="screens[screen][0]"
    :description="screens[screen][1]"
    :sheet="sheet"
  >
    <template #trigger>
      <button
        class="viewer"
        :class="{ small: compact || sheet }"
        :title="label + ' · ' + a.status"
        :aria-label="label"
        @click="screen = a.offer ? 'merge' : sync ? 'menu' : a.guestMode ? 'login' : 'check'"
      >
        <span class="avatar"
          ><template v-if="name && sync">{{ initial }}</template
          ><UserRound v-else :size="19" /><i
            v-if="sync || a.expired"
            :class="{ online, working: a.status === 'Syncing…' }"
        /></span>
        <span v-if="!compact && !sheet" class="who"
          ><b>{{ sync ? name : label }}</b
          ><small>{{ a.guestMode && !a.expired ? 'Sync your library' : a.status }}</small></span
        >
        <ChevronRight v-if="!compact && !sheet" :size="16" />
      </button>
    </template>
    <div class="account">
      <form v-if="screen === 'login' || registering" novalidate @submit.prevent="submit">
        <label
          >Username<input
            v-model="username"
            autocomplete="username"
            autocapitalize="off"
            spellcheck="false"
            maxlength="32"
            required
        /></label>
        <small v-if="registering">3–32 letters (A–Z), digits or underscores</small>
        <label
          >Password<span class="secret"
            ><input
              v-model="password"
              :autocomplete="registering ? 'new-password' : 'current-password'"
              :type="visible ? 'text' : 'password'"
              maxlength="128"
              required />
            <button
              type="button"
              class="icon"
              :aria-label="visible ? 'Hide password' : 'Show password'"
              @click="visible = !visible"
            >
              <EyeOff v-if="visible" /><Eye v-else /></button></span
        ></label>
        <template v-if="registering">
          <small>15–128 characters, up to 256 bytes</small>
          <label
            >Confirm password<input
              v-model="confirm"
              autocomplete="new-password"
              maxlength="128"
              :type="visible ? 'text' : 'password'"
              required
          /></label>
        </template>
        <p v-if="validation" role="alert">{{ validation }}</p>
        <button class="primary" :disabled="a.working">
          {{ a.working ? 'Please wait…' : screens[screen][0] }}
        </button>
        <button
          type="button"
          class="text"
          :disabled="a.working"
          @click="show(registering ? 'login' : 'register')"
        >
          {{ registering ? 'Back to sign in' : 'Create account' }}
        </button>
      </form>
      <template v-else-if="screen === 'check'">
        <p role="status">{{ a.status }}</p>
        <button class="primary" @click="a.retry">Retry</button>
        <button
          class="text"
          @click="
            () => {
              a.guestMode = true
              open = false
            }
          "
        >
          Browse as guest
        </button>
      </template>
      <template v-else-if="sync">
        <template v-if="screen === 'merge' && a.preview">
          <div class="compare">
            <div v-for="group in counts" :key="group.title">
              <strong>{{ group.title }}</strong>
              <span>{{ group.data?.saved.length }} saved</span>
              <span>{{ count(group.data?.folders.length ?? 0, 'folder') }}</span>
              <span>{{ count(group.data?.bookmarks.length ?? 0, 'collection') }}</span>
            </div>
          </div>
          <p>
            Add {{ count(a.preview.saved.length, 'wallpaper') }},
            {{ count(a.preview.folders.length, 'folder') }} and
            {{ count(a.preview.bookmarks.length, 'collection') }}. Already saved ·
            {{ a.preview.duplicate }}.
          </p>
          <p
            v-for="folder in a.preview.folders.filter((f) => f.original !== f.name)"
            :key="folder.original"
          >
            Import as a separate folder · {{ folder.original }} → {{ folder.name }}
          </p>
          <small
            >Unavailable items kept here · {{ a.preview.unavailable }}. Your device copy, history
            and preferences remain local.</small
          >
          <button
            class="primary"
            :disabled="a.working || !sync.confirmed || !!pending"
            @click="decide(true)"
          >
            Merge libraries
          </button>
          <button class="row" :disabled="a.working || !sync.confirmed" @click="decide(false)">
            Keep separate <small>No upload</small>
          </button>
          <button class="text" @click="open = false">Cancel · Decide later</button>
        </template>
        <template v-else-if="screen === 'logout' || screen === 'all'">
          <p v-if="pending">Pending changes kept here · {{ pending }}. Sign back in to resume.</p>
          <p v-else>
            Private data stays in this browser profile. Use a separate profile on shared devices.
          </p>
          <button
            v-if="pending"
            class="row"
            @click="
              () => {
                a.retry()
                home()
              }
            "
          >
            Sync first
          </button>
          <button class="primary" :disabled="a.working" @click="logout">
            {{
              screen === 'all'
                ? 'Sign out everywhere'
                : pending
                  ? 'Sign out and keep changes'
                  : 'Sign out'
            }}
          </button>
          <button class="text" @click="home">Cancel</button>
        </template>
        <template v-else-if="screen === 'conflict' && sync.blocked && head">
          <strong>{{ describe[head.command.type] }}</strong>
          <p v-if="details">{{ details }}</p>
          <p v-if="'name' in head.command">Proposed name · {{ head.command.name }}</p>
          <p v-if="'folderId' in head.command">
            Account folder ·
            {{
              sync.base.folders.find(
                (f) => f.id === ('folderId' in head!.command ? head!.command.folderId : ' '),
              )?.name ?? 'Unavailable'
            }}
          </p>
          <p>{{ explanation[sync.blocked] }}</p>
          <button
            class="primary"
            :disabled="!sync.confirmed"
            @click="
              () => {
                sync?.resolve(false)
                home()
              }
            "
          >
            Keep account version
          </button>
          <button
            v-if="sync.blocked === 'STALE_REVISION'"
            class="row"
            :disabled="!sync.confirmed"
            @click="
              () => {
                sync?.resolve(true)
                home()
              }
            "
          >
            Apply my change
          </button>
          <button class="text" @click="home">Decide later</button>
        </template>
        <template v-else>
          <div class="identity">
            <span class="avatar">{{ initial }}</span><b
              >{{ sync.confirmed ? '' : 'Last seen · ' }}{{ name }}</b
            >
          </div>
          <div class="summary">
            <strong role="status"
              ><CloudCheck v-if="online" /><CloudOff
                v-else-if="a.status === 'Offline'"
              /><CloudAlert v-else />{{ a.status }}</strong
            >
            <span>{{ count(pending, 'pending change') }}</span>
            <small v-if="sync.journal.last"
              >Last synced {{ new Date(sync.journal.last).toLocaleString('en') }}</small
            >
            <p v-if="sync.problem">{{ sync.problem }}</p>
            <button v-if="sync.blocked" class="primary" @click="show('conflict')">
              Review changes
            </button>
            <button v-if="!online && !sync.busy" class="text" @click="a.retry">Retry</button>
          </div>
          <template v-if="screen === 'settings'">
            <p>
              Favorites, folders and collections sync across devices. Recent views and downloads
              stay in this browser.
            </p>
            <button v-if="canReview" class="row" @click="a.review(true)">
              <Layers3 />Review device library
            </button>
            <button class="row danger" @click="show('all')">
              <ShieldCheck />Sign out everywhere
            </button>
            <button class="text" @click="home"><ArrowLeft />Back</button>
          </template>
          <template v-else>
            <button class="row" @click="show('settings')">
              <Settings2 />Account settings<ChevronRight />
            </button>
            <button v-if="online || sync.busy" class="row" :disabled="sync.busy" @click="a.retry">
              <RefreshCw />Sync now
            </button>
            <button class="row danger" @click="show('logout')"><LogOut />Sign out</button>
          </template>
        </template>
      </template>
      <p v-if="a.error" role="status">{{ a.error }}</p>
    </div>
  </MoonOverlay>
</template>
<style scoped>
.viewer,
.identity,
.row,
.text,
.summary strong {
  display: flex;
  align-items: center;
  gap: 12px;
}
.viewer {
  position: absolute;
  bottom: 18px;
  left: 14px;
  right: 14px;
  padding: 12px;
  border-radius: 20px;
  background: #191626eb;
  backdrop-filter: blur(16px);
  border: 1px solid #e4dcff30;
  text-align: left;
  transition: background var(--motion);
}
.viewer:hover,
.row:hover {
  background: #332b49;
}
.viewer.small {
  padding: 3px;
  left: 18px;
  right: auto;
  border-radius: 50%;
}
.avatar {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  background: linear-gradient(135deg, #514365, #302445);
  color: #f3eaff;
  font-weight: 650;
  font-size: 13px;
  border: 1px solid #cfb8ff40;
}
i {
  position: absolute;
  right: -1px;
  bottom: -1px;
  width: 12px;
  height: 12px;
  border: 2px solid var(--surface);
  background: var(--warning);
  border-radius: 50%;
}
.online {
  background: var(--success);
}
.working {
  background: var(--accent);
}
.who {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
  font-size: 14px;
}
.who b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
small,
.summary span {
  color: var(--muted);
  font-size: 13px;
}
.account,
.account form,
.account label,
.summary,
.compare > div {
  display: grid;
  gap: 12px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.account {
  font-size: 14px;
  overflow-wrap: anywhere;
}
.account label {
  gap: 7px;
  font-weight: 600;
}
input,
.row,
.summary,
.compare > div {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--raised);
  padding: 14px;
  min-width: 0;
}
input {
  width: 100%;
  height: 48px;
  font-size: 16px;
  font-weight: 400;
}
input:focus-visible {
  outline: 2px solid var(--accent);
}
.secret {
  display: flex;
  position: relative;
}
.secret input {
  padding-right: 46px;
}
.secret button {
  position: absolute;
  right: 3px;
  top: 3px;
}
.account p {
  margin: 0;
  color: var(--muted);
}
.account .danger,
.account [role='alert'] {
  color: var(--danger);
}
.row,
.text {
  min-height: 44px;
  font-weight: 600;
}
.row {
  text-align: left;
}
.row > :last-child:not(:first-child) {
  margin-left: auto;
}
.row svg,
.text svg,
.summary svg {
  width: 18px;
  height: 18px;
}
.text,
.summary strong,
.compare strong {
  color: var(--accent);
}
.text {
  justify-content: center;
}
.account .primary {
  margin-top: 5px;
  height: auto;
  min-height: 46px;
  padding: 10px 14px;
}
.summary,
.compare > div {
  gap: 6px;
}
.compare {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  font-size: 13px;
}
button:disabled {
  opacity: 0.6;
  cursor: default;
}
@media (max-width: 799px) {
  .viewer.small {
    top: 12px;
    bottom: auto;
    left: auto;
    right: var(--gutter);
  }
}
@media (max-width: 360px) {
  .compare > div {
    padding: 10px;
  }
}
</style>
