<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { consentKey, readChoice, sessionKey, type Choice } from './policy'
import { track } from './events'

const props = defineProps<{ fixture: boolean }>()
const router = useRouter()
const choice = ref<Choice>()
const ready = ref(false)
const dialog = ref<HTMLDialogElement>()
const failed = ref(false)
const last = ref<number>()
const blocked =
  navigator.doNotTrack === '1' ||
  ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl === true)
let stop: (() => void) | undefined
let version = 0
let owner: string | undefined
function disable() {
  version++
  stop?.()
  owner = undefined
  last.value = undefined
  stop = undefined
}
function sync() {
  try {
    const state = readChoice(localStorage.getItem(consentKey), Date.now())
    choice.value = state?.choice
    if (!blocked && state?.id && owner === state.id) return
    disable()
    if (!blocked && state?.id) {
      const id = state.id
      owner = id
      const current = version
      void import('./client')
        .then(({ start }) => {
          if (
            version === current &&
            readChoice(localStorage.getItem(consentKey), Date.now())?.id === id
          )
            stop = start(router, id, props.fixture, (id) => (last.value = id))
        })
        .catch(() => {
          disable()
          failed.value = true
        })
    } else {
      localStorage.removeItem(sessionKey)
      localStorage.removeItem(sessionKey + '.seen')
      if (!state && localStorage.getItem(consentKey)) localStorage.removeItem(consentKey)
    }
  } catch {
    disable()
    failed.value = true
  }
}
function select(next: Choice) {
  if (next === choice.value && !failed.value) {
    dialog.value?.close()
    return
  }
  disable()
  failed.value = false
  try {
    localStorage.removeItem(consentKey)
    localStorage.setItem(
      consentKey,
      JSON.stringify({
        choice: next,
        time: Date.now(),
        id: next === 'allow' ? crypto.randomUUID() : undefined,
      }),
    )
    sync()
  } catch {
    failed.value = true
  }
  dialog.value?.close()
}
function answer(answer: 'yes' | 'no') {
  if (last.value) track({ event: 'installation_feedback', answer, id: last.value })
  last.value = undefined
}
function storage(e: StorageEvent) {
  if (e.key === null || e.key === consentKey) sync()
}
let timer: number
onMounted(() => {
  sync()
  ready.value = true
  window.addEventListener('storage', storage)
  window.addEventListener('pageshow', sync)
  timer = window.setInterval(sync, 60000)
})
onUnmounted(() => {
  clearInterval(timer)
  disable()
  window.removeEventListener('storage', storage)
  window.removeEventListener('pageshow', sync)
})
</script>
<template>
  <footer class="privacy" :class="{ inline: router.currentRoute.value.name !== 'home' }">
    <button class="plain" @click="dialog?.showModal()">Privacy &amp; analytics</button>
    <a href="https://x.com/NeuroDreamsMG" rel="noreferrer" target="_blank">NeuroDreams on X ↗</a>
    <aside v-if="ready && !choice && !failed && !blocked" aria-label="Optional analytics">
      <p>
        Help improve the gallery? With your permission, PostHog EU measures visits, clicks and
        download requests using a random browser ID for 180 days. Downloads work either way.
      </p>
      <div>
        <button class="plain" @click="dialog?.showModal()">Details</button
        ><button class="button" @click="select('decline')">Decline</button
        ><button class="button" @click="select('allow')">Allow</button>
      </div>
    </aside>
    <dialog ref="dialog" aria-labelledby="privacy-title">
      <h2 id="privacy-title">Privacy &amp; analytics</h2>
      <p>
        {{
          failed
            ? 'Analytics unavailable.'
            : blocked
              ? 'Analytics off by browser preference.'
              : choice === 'allow'
                ? 'Optional analytics on.'
                : choice === 'exclude'
                  ? 'Browser excluded.'
                  : 'Optional analytics off.'
        }}
      </p>
      <p>
        NeuroDreamsVerse keeps your library and preferences in this browser. Optional analytics
        helps us choose artwork and improve performance. PostHog EU receives a random browser and
        session ID, time, source category, public artwork and collection names, selected controls,
        device category, browser family, performance samples and download outcomes.
      </p>
      <p>
        No recordings, search text, folder names or account IDs. Network requests expose your IP to
        the provider. We disable location enrichment. Your choice and browser ID expire after 180
        days. A session resets after 30 minutes idle. Exclusion lasts until you change it or clear
        site data.
      </p>
      <p>
        Decline anytime to stop collection and clear analytics IDs. Previously sent events remain
        for up to one year on the PostHog free plan. Contact @NeuroDreamsMG on X for privacy
        requests.
      </p>
      <div v-if="last">
        <p>Did you set the last wallpaper on your device? (Optional)</p>
        <button class="button" @click="answer('yes')">Yes</button
        ><button class="button" @click="answer('no')">No</button>
      </div>
      <div>
        <button class="button" @click="select('decline')">Decline</button
        ><button v-if="!blocked" class="button" @click="select('allow')">Allow</button>
      </div>
      <div>
        <button class="plain" @click="select('exclude')">Exclude this browser</button
        ><button class="plain" @click="dialog?.close()">Close</button>
      </div>
    </dialog>
  </footer>
</template>
<style scoped>
.privacy {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 20px 12px calc(88px + env(safe-area-inset-bottom));
  font-size: 14px;
  color: #ded9f3;
}
.privacy aside {
  position: fixed;
  z-index: 24;
  inset: auto 16px calc(20px + env(safe-area-inset-bottom)) auto;
  max-height: 45dvh;
  overflow: auto;
  width: min(410px, calc(100% - 32px));
  border-radius: 20px;
  background: #191728;
  color: #faf8ff;
  padding: 18px;
  border: 1px solid #554f70;
  box-shadow: 0 12px 40px #0006;
}
/* On artwork routes never float a prompt above the download actions. */
.privacy.inline aside {
  position: static;
  max-height: none;
}
.privacy p {
  line-height: 1.5;
  margin: 0 0 12px;
}
.privacy div {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.privacy .button,
.privacy button.plain {
  font-size: 14px;
  padding: 6px 12px;
  min-height: 44px;
}
.privacy dialog {
  max-height: 85dvh;
  overflow: auto;
  max-width: min(32rem, 94vw);
  padding: 20px;
}
.privacy h2 {
  font-size: 26px;
  margin: 0 0 12px;
}
@media (max-width: 740px) {
  .privacy aside {
    bottom: calc(80px + env(safe-area-inset-bottom));
  }
}
</style>
