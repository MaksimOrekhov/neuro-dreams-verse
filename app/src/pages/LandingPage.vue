<script setup lang="ts">
import { onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import App from '../moonlight/App.vue'
import { cancelOriginal } from '../moonlight/actions'
import { library } from '../moonlight/library'
import { installMotion } from '../moonlight/motion'

const props = defineProps<{ resume: string }>()
const router = useRouter()
useEventListener('pagehide', cancelOriginal)
onMounted(() => {
  library.load()
  installMotion(router)
  if (props.resume && props.resume !== router.currentRoute.value.fullPath) {
    void router.replace(props.resume).catch(() => undefined)
  }
})
</script>
<template>
  <App />
</template>
<style>
/* Keep the original-download and Undo actions clear of the zoom control. */
[data-path] .on-work .notice.undo {
  top: clamp(100px, 26svh, 230px);
}
@media (min-width: 741px), (orientation: landscape) {
  [data-path] .on-work .notice.undo {
    left: 25%;
    max-width: min(45vw, 385px);
  }
}
</style>
