<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleUserRound } from '@lucide/vue'
import type { Account } from './session'

const { account } = defineProps<{ account: Account }>()
const route = useRoute()
const router = useRouter()
const name = computed(() => account.sync && account.session.viewer?.username)
const label = computed(() => (name.value ? 'Account · ' + name.value : 'Sign in'))
// The journal and retry controls must remain reachable if connectivity
// drops before the first visit to the account page.
onMounted(() => {
  void import('./AccountPanel.vue').catch(() => undefined)
})
function open() {
  const view = account.offer ? 'import' : !account.sync ? 'sign-in' : undefined
  const target = { path: '/account', query: { view } }
  if (route.name === 'account') void router.replace(target)
  else void router.push(target)
}
watch(
  () => account.offer,
  (offer) => {
    if (offer && route.name !== 'account') open()
  },
  { immediate: true },
)
</script>
<template>
  <button
    id="account-key"
    class="viewer account-key"
    :class="{ 'router-link-active': route.name === 'account' }"
    :title="label + ' · ' + account.status"
    :aria-label="label + ' · ' + account.status"
    :aria-current="route.name === 'account' ? 'page' : undefined"
    @click="open"
  >
    <span v-if="name">{{ name[0].toUpperCase() }}</span>
    <CircleUserRound v-else />
  </button>
</template>
