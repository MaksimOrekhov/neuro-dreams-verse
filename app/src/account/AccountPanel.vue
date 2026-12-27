<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import {
  UserRound,
  CloudCheck,
  CloudOff,
  LogOut,
  Eye,
  EyeOff,
  RefreshCw,
  CloudAlert,
  FolderHeart,
  ArrowUpRight,
  ArrowLeft,
  Settings2,
} from '@lucide/vue'
import { back } from '../moonlight/actions'
import { library } from '../moonlight/library'
import { syncTime } from './time'
import SyncReview from './SyncReview.vue'

// This route is installed only for the existing loopback session.
const a = library.viewer!
const route = useRoute()
const router = useRouter()
const view = computed(() => route.query.view)
const sync = computed(() => a.sync)
const online = computed(() => a.status === 'Synced')
const registering = computed(() => view.value === 'create')
const pending = computed(() => sync.value?.queue.length ?? 0)
const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')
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
const username = ref(''),
  password = ref(''),
  confirm = ref(''),
  visible = ref(false),
  validation = ref('')
const signOut = ref<HTMLDialogElement>()
const everywhere = ref(false)
const reviewing = ref(false)
const content = ref<HTMLElement>()
const now = ref(Date.now())
const time = computed(() => syncTime(sync.value?.journal.last, now.value))
watch(
  () => sync.value?.journal.last,
  (last, _, cleanup) => {
    if (!last) return
    let timer = 0
    function update() {
      clearTimeout(timer)
      now.value = Date.now()
      if (!document.hidden) timer = window.setTimeout(update, 30000)
    }
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    cleanup(() => {
      clearTimeout(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    })
  },
  { immediate: true },
)
function reset() {
  password.value = ''
  confirm.value = ''
  visible.value = false
  validation.value = ''
}
function go(next?: 'create' | 'sign-in' | 'import' | 'settings') {
  if (route.name === 'account') void router.replace({ path: '/account', query: { view: next } })
}
function show(next?: 'create' | 'sign-in' | 'settings') {
  a.error = ''
  if (a.offer) a.cancel()
  go(next)
}
watch(view, () => {
  reset()
  reviewing.value = false
})
watch(
  () => a.offer,
  (offer) => {
    if (offer) go('import')
    else if (view.value === 'import') go()
  },
  { immediate: true },
)
watch(
  () => sync.value?.owner,
  () => {
    reset()
    username.value = ''
    reviewing.value = false
    signOut.value?.close()
  },
)
watch(
  () => sync.value?.blocked,
  (reason) => {
    if (!reason) reviewing.value = false
  },
)
watch([view, reviewing], async () => {
  await nextTick()
  const target = content.value?.querySelector<HTMLElement>('input') ?? content.value
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'nearest' })
})
useEventListener('keydown', (event) => {
  if (
    event.key === 'Escape' &&
    !event.defaultPrevented &&
    !document.querySelector('dialog[open]')
  ) {
    if (reviewing.value) reviewing.value = false
    else back('/saved')
  }
})
onBeforeUnmount(() => {
  reset()
  if (a.offer) a.cancel()
  a.error = ''
})
watch(validation, async (value) => {
  if (!value) return
  await nextTick()
  content.value?.querySelector('form .primary')?.scrollIntoView({ block: 'nearest' })
})
async function submit() {
  if (a.working) return
  a.error = ''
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
    if (a.error.startsWith('Request accepted')) go('sign-in')
    return
  }
  await a.change({ action: 'login', body })
  if (!a.error && a.sync) go(a.offer ? 'import' : undefined)
}
function logout(all = false) {
  a.error = ''
  everywhere.value = all
  signOut.value?.showModal()
}
function browseAsGuest() {
  a.guestMode = true
  show()
}
function syncFirst() {
  signOut.value?.close()
  a.retry()
}
async function confirmLogout() {
  await a.change({ action: everywhere.value ? 'logoutAll' : 'logout' })
  if (!a.sync) go()
}
</script>
<template>
  <section class="wrap profile">
    <div class="identity">
      <UserRound />
      <h1>{{ sync ? 'Your account' : a.expired ? 'Session expired' : 'Account' }}</h1>
      <p v-if="a.expired">
        Sign in again to sync your library. Your changes are still on this device.
      </p>
      <p v-else-if="sync">
        {{ sync.confirmed ? '' : 'Last seen · ' }}{{ a.session.viewer?.username }} · Local account
      </p>
      <p v-else>Your guest library stays in this browser.</p>
      <RouterLink class="plain" to="/saved">Open library <ArrowUpRight /></RouterLink>
    </div>
    <div ref="content" class="stack account" tabindex="-1" :aria-busy="a.working">
      <template v-if="!sync && !a.guestMode">
        <h2 :aria-label="a.status">
          <span role="status">{{ a.status }}</span>
        </h2>
        <p>Private changes wait until we can confirm your account.</p>
        <div class="actions">
          <button class="button primary" :disabled="a.working" @click="a.retry">Retry</button>
          <button class="plain" :disabled="a.working" @click="browseAsGuest">
            Browse as guest
          </button>
        </div>
      </template>
      <template v-else-if="!sync">
        <form
          v-if="view === 'sign-in' || registering || a.expired"
          class="stack"
          novalidate
          @submit.prevent="submit"
        >
          <h2>{{ registering ? 'Create account' : 'Sign in' }}</h2>
          <p v-if="registering">Use a unique password. There’s no password recovery here.</p>
          <p v-else>Access your favorites, folders and collections on this local server.</p>
          <label class="stack"
            >Username<input
              v-model="username"
              name="username"
              autocomplete="username"
              autocapitalize="off"
              spellcheck="false"
              maxlength="32"
              :aria-describedby="registering ? 'username-help' : undefined"
              required
          /></label>
          <small v-if="registering" id="username-help"
            >3–32 letters (A–Z), digits or underscores</small
          >
          <div class="stack field">
            <label for="account-password">Password</label>
            <div class="line">
              <input
                id="account-password"
                v-model="password"
                name="password"
                :autocomplete="registering ? 'new-password' : 'current-password'"
                :type="visible ? 'text' : 'password'"
                maxlength="128"
                :aria-describedby="registering ? 'password-help' : undefined"
                required
              />
              <button
                type="button"
                class="round"
                :aria-label="visible ? 'Hide password' : 'Show password'"
                @click="visible = !visible"
              >
                <EyeOff v-if="visible" /><Eye v-else />
              </button>
            </div>
          </div>
          <template v-if="registering">
            <small id="password-help">15–128 characters, up to 256 bytes</small>
            <label class="stack"
              >Confirm password<input
                v-model="confirm"
                autocomplete="new-password"
                maxlength="128"
                :type="visible ? 'text' : 'password'"
                required
            /></label>
          </template>
          <p v-if="validation" role="alert">{{ validation }}</p>
          <p v-if="a.error" role="status">{{ a.error }}</p>
          <div class="actions">
            <button class="button primary" :disabled="a.working">
              {{ a.working ? 'Please wait…' : registering ? 'Create account' : 'Sign in' }}
            </button>
            <button
              type="button"
              class="plain"
              :disabled="a.working"
              @click="a.expired ? back('/saved') : show()"
            >
              Continue as guest
            </button>
          </div>
          <button
            type="button"
            class="plain"
            :disabled="a.working"
            @click="show(registering ? 'sign-in' : 'create')"
          >
            {{ registering ? 'Sign in instead' : 'Create account' }}
          </button>
        </form>
        <template v-else>
          <h2>Guest library</h2>
          <p>
            {{ a.guest.saved.length }} saved · {{ count(a.guest.folders.length, 'folder') }} ·
            {{ count(a.guest.bookmarks.length, 'collection') }}
          </p>
          <div class="actions">
            <button class="button primary" @click="show('sign-in')">Sign in</button>
            <button class="button" @click="show('create')">Create account</button>
          </div>
          <p>Sign in to sync favorites, folders and collections across devices.</p>
        </template>
      </template>
      <template v-else-if="a.offer && a.preview">
        <h2>Import guest library</h2>
        <div>
          <p v-for="group in counts" :key="group.title">
            {{ group.title }} · {{ group.data?.saved.length }} saved,
            {{ count(group.data?.folders.length ?? 0, 'folder') }},
            {{ count(group.data?.bookmarks.length ?? 0, 'collection') }}
          </p>
        </div>
        <p>
          Add {{ count(a.preview.saved.length, 'wallpaper') }},
          {{ count(a.preview.folders.length, 'folder') }} and
          {{ count(a.preview.bookmarks.length, 'collection') }}. Already saved ·
          {{ a.preview.duplicate }}. Unavailable · {{ a.preview.unavailable }}.
        </p>
        <p
          v-for="folder in a.preview.folders.filter((f) => f.original !== f.name)"
          :key="folder.original"
        >
          Import as a separate folder · {{ folder.original }} → {{ folder.name }}
        </p>
        <p>Your device copy, history and preferences remain local.</p>
        <div class="actions">
          <button
            class="button primary"
            :disabled="a.working || !sync.confirmed || !!pending"
            @click="a.decide(true)"
          >
            Merge libraries
          </button>
          <button
            class="plain"
            :disabled="a.working || !sync.confirmed || !!pending"
            @click="a.decide(false)"
          >
            Keep separate
          </button>
          <button class="plain" :disabled="a.working" @click="show()">Decide later</button>
        </div>
      </template>
      <template v-else>
        <h2 class="inline" :aria-label="a.status">
          <CloudCheck v-if="online" /><RefreshCw v-else-if="sync.busy" />
          <CloudOff v-else-if="a.status === 'Offline'" /><CloudAlert v-else />
          <span role="status">{{ a.status }}</span>
        </h2>
        <div class="summary">
          <span>{{ count(pending, 'pending change') }}</span>
          <details v-if="time">
            <summary>
              {{ online ? 'Last synced' : 'Last complete sync' }} · {{ time.label }}
            </summary>
            <time :datetime="time.iso">{{ time.full }}</time>
          </details>
        </div>
        <p v-if="sync.problem" role="status">{{ sync.problem }}</p>
        <p v-else-if="a.status === 'Offline'">Your changes will sync when you reconnect.</p>
        <p v-if="sync.message" role="status">{{ sync.message }}</p>
        <SyncReview v-if="reviewing && sync.blocked" :sync="sync" @close="reviewing = false" />
        <template v-else>
          <p v-if="sync.blocked">Sync is paused until you review a pending change.</p>
          <div class="actions">
            <button v-if="sync.blocked" class="button primary" @click="reviewing = true">
              Review changes
            </button>
            <button
              v-if="online || sync.busy"
              class="button primary"
              :disabled="sync.busy"
              @click="a.retry"
            >
              <RefreshCw />Sync now
            </button>
            <button
              v-else-if="!sync.blocked || !sync.confirmed || sync.problem"
              class="button primary"
              @click="a.retry"
            >
              <RefreshCw />Retry
            </button>
            <button
              v-if="canReview"
              class="button"
              :disabled="!sync.confirmed"
              @click="a.review(true)"
            >
              <FolderHeart />Review guest library
            </button>
          </div>
          <template v-if="view === 'settings'">
            <h2>Account settings</h2>
            <p>
              Favorites, folders and collections sync across devices. Recent views and downloads
              stay in this browser.
            </p>
          </template>
          <div class="actions">
            <button class="plain" @click="logout()"><LogOut />Sign out</button>
            <button class="plain" @click="logout(true)">Sign out everywhere</button>
            <button v-if="view === 'settings'" class="plain" @click="show()">
              <ArrowLeft />Back
            </button>
            <button v-else class="plain" @click="show('settings')">
              <Settings2 />Account settings
            </button>
          </div>
        </template>
      </template>
      <p v-if="a.error && !signOut?.open && (sync || !a.guestMode)" role="status">{{ a.error }}</p>
    </div>
    <dialog ref="signOut" aria-labelledby="out-title">
      <div class="stack">
        <h2 id="out-title">{{ everywhere ? 'Sign out everywhere?' : 'Sign out?' }}</h2>
        <p v-if="everywhere">This ends every session for this account, including this device.</p>
        <p v-if="pending">Pending changes kept here · {{ pending }}. Sign back in to resume.</p>
        <p v-else>
          You’ll return to the guest library. Private data stays in this browser profile. Use a
          separate profile on shared devices.
        </p>
        <p v-if="a.error" role="status">{{ a.error }}</p>
        <div class="actions">
          <button class="button" autofocus :disabled="a.working" @click="signOut?.close()">
            Cancel
          </button>
          <button v-if="pending" class="button" :disabled="a.working" @click="syncFirst">
            Sync first
          </button>
          <button class="button primary" :disabled="a.working" @click="confirmLogout">
            {{
              everywhere
                ? 'Sign out everywhere'
                : pending
                  ? 'Sign out and keep changes'
                  : 'Sign out'
            }}
          </button>
        </div>
      </div>
    </dialog>
  </section>
</template>
<style scoped>
.profile {
  max-width: 1250px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8vw;
  min-height: 60svh;
  align-items: center;
}
.identity,
.account {
  min-width: 0;
  overflow-wrap: anywhere;
}
.identity > svg {
  width: 44px;
  height: 44px;
  color: var(--ink);
  margin-bottom: 20px;
  stroke-width: 1.25;
}
.identity p {
  margin-block: 16px;
}
.identity a,
.inline {
  color: var(--ink);
}
.account {
  padding-block: 32px;
  border-block: 1px solid var(--line);
  gap: 22px;
}
.account .actions,
.account .inline {
  justify-content: flex-start;
}
.account h2 {
  font-size: clamp(34px, 4vw, 48px);
}
.field,
label.stack {
  gap: 4px;
}
.line {
  display: flex;
  align-items: center;
  gap: 10px;
}
.line input {
  flex: 1;
}
.line button {
  min-height: 48px;
  min-width: 48px;
}
.account [role='alert'] {
  color: var(--error);
}
small {
  margin-top: -10px;
  color: var(--faint);
}
.summary {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0 12px;
  color: var(--faint);
  font-variant-numeric: tabular-nums;
}
summary {
  cursor: pointer;
  padding-block: 10px;
}
summary:focus-visible {
  outline: var(--focus-width) solid var(--ink);
  outline-offset: var(--focus-offset);
}
@media (max-width: 780px) {
  .profile {
    grid-template-columns: 1fr;
    gap: 16px;
    align-content: start;
  }
  .identity > svg {
    display: none;
  }
  .identity p {
    margin-block: 10px 0;
  }
  .account {
    padding-block: 20px;
    gap: 15px;
  }
}
@media (min-width: 781px) and (max-height: 500px) {
  .identity {
    align-self: start;
    padding-top: 24px;
  }
}
</style>
