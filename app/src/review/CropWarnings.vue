<script setup lang="ts">
import type { Crop } from './CropFrame.vue'
defineProps<{ crop: Crop }>()
</script>
<template>
  <span class="warnings"
    ><span v-if="crop.clockRisk">Clock overlap risk</span
    ><span v-if="crop.undersized">Below 1080&nbsp;px</span></span
  >
</template>
