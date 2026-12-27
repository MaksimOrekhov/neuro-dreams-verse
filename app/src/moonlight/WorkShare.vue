<script setup lang="ts">
import { Link2, Share2 } from '@lucide/vue'
import { copyLink, share } from './state'

const emit = defineEmits<{ invoked: [] }>()
const props = defineProps<{ title: string; path: string }>()
function send(copy: boolean) {
  emit('invoked')
  if (copy) void copyLink(props.path)
  else void share(props.title, props.path)
}
</script>

<template>
  <button class="plain" data-act="share" @click="send(false)"><Share2 />Share</button>
  <button class="plain" data-act="copy" @click="send(true)"><Link2 />Copy link</button>
</template>
