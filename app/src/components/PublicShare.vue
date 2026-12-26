<script setup lang="ts">
import { ref } from 'vue'
import { Share, Link2 } from '@lucide/vue'
import { canonical } from '../publicLinks'
const props = defineProps<{ path: string; title: string }>()
const status = ref('')
async function send(native: boolean) {
  const url = canonical(props.path)
  status.value = ''
  if (native && navigator.share) {
    try {
      await navigator.share({ title: props.title, url })
      return
    } catch (error) {
      if ((error as Error).name === 'AbortError') return
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    status.value = 'Link copied'
  } catch {
    status.value = url
  }
}
</script>
<template>
  <div class="sharing">
    <button @click="send(true)"><Share :size="17" /> Share</button>
    <button @click="send(false)"><Link2 :size="17" /> Copy link</button>
    <span role="status">{{ status }}</span>
  </div>
</template>
<style scoped>
.sharing,
button {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.sharing {
  column-gap: 22px;
  color: var(--accent);
  font-size: 14px;
  overflow-wrap: anywhere;
}
button {
  min-height: 44px;
}
button:hover {
  text-decoration: underline;
}
</style>
