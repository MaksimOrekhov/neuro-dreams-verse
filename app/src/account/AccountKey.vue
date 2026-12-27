<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleUserRound } from '@lucide/vue'
import type { Account } from './session'

const { account } = defineProps<{ account: Account }>()
const route = useRoute()
const router = useRouter()
const name = computed(() => account.sync && account.session.viewer?.username)
const label = computed(() => (name.value ? 'Account · ' + name.value : 'Sign in'))
function open() {
  const view = account.offer ? 'import' : account.guestMode ? 'sign-in' : undefined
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
