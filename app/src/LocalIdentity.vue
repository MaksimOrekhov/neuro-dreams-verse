<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { activeViewer, identity, type Session } from './identity'
const session = ref<Session>({ status: 'Checking' })
const username = ref(''),
  password = ref(''),
  message = ref(''),
  busy = ref(false)
const client = identity((value) => {
  session.value = value
})
const channel = new BroadcastChannel('ndv-session')
channel.onmessage = ({ data }) => {
  if (data !== 'changed' && data !== 'recheck') return
  client.invalidate(data)
  message.value = ''
  void client.refresh()
}
const events = ['focus', 'online', 'pageshow']
for (const event of events) window.addEventListener(event, client.refresh)
onUnmounted(() => {
  channel.close()
  for (const event of events) window.removeEventListener(event, client.refresh)
})
void client.refresh()
async function submit(action: 'login' | 'register' | 'logout' | 'logoutAll') {
  if (busy.value) return
  const body = { username: username.value, password: password.value }
  password.value = ''
  busy.value = true
  message.value = ''
  try {
    message.value = await client.change(
      action === 'login' || action === 'register' ? { action, body } : { action },
      (signal) => channel.postMessage(signal),
    )
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main>
    <span class="eyebrow">NeuroDreamsVerse · Local only</span>
    <h1>Viewer session</h1>
    <p>Use disposable credentials. Your guest library stays separate.</p>
    <output
      >{{ session.status
      }}<template v-if="session.viewer">
        · {{ session.status === 'Signed in' ? '' : 'Last seen '
        }}{{ session.viewer.username }}</template
      ></output
    >
    <div>
      <button :disabled="busy" @click="client.refresh">Retry</button>
      <template v-if="activeViewer(session)">
        <button :disabled="busy" @click="submit('logout')">Log out</button>
        <button :disabled="busy" @click="submit('logoutAll')">Log out everywhere</button>
      </template>
    </div>
    <form autocomplete="off" @submit.prevent="submit('login')">
      <label
        >Username<input
          v-model="username"
          required
          pattern="[A-Za-z0-9_]{3,32}"
          maxlength="32"
          autocapitalize="off"
          spellcheck="false"
      /></label>
      <label
        >Password<input v-model="password" type="password" required minlength="15" maxlength="128"
      /></label>
      <small
        >Use 3–32 letters (A–Z), digits or underscores and a password of 15–128 characters (up to
        256 bytes).</small
      >
      <div>
        <button class="primary" :disabled="busy">Sign in</button>
        <button type="button" :disabled="busy" @click="submit('register')">Register locally</button>
      </div>
    </form>
    <p role="status">{{ message }}</p>
    <a href="/">Open gallery</a>
  </main>
</template>
<style scoped>
main {
  width: min(100%, 29rem);
  margin: 6vh auto;
  padding: var(--gutter);
  background: var(--surface);
  border-radius: var(--radius-xl);
}
h1 {
  font: 500 2.6rem var(--serif);
  margin: var(--space-4) 0;
}
output,
a {
  color: var(--accent);
  overflow-wrap: anywhere;
}
small,
p {
  color: var(--muted);
}
div {
  display: flex;
  flex-wrap: wrap;
  gap: var(--gap);
  align-items: center;
  margin-block: var(--space-4);
}
button {
  min-height: 44px;
}
button:disabled {
  opacity: 0.5;
}
input {
  display: block;
  width: 100%;
  margin: 8px 0 16px;
  padding: 12px;
  background: var(--raised);
  border-radius: var(--radius);
  font-size: 16px;
}
</style>
