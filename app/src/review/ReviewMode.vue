<script setup lang="ts">
import { LockKeyhole, Image as ImageIcon } from '@lucide/vue'
const mode = defineModel<string>({ required: true })
</script>
<template>
  <div role="group" aria-label="Screen overlay" class="switch">
    <button
      v-for="choice in ['Clean', 'Lock']"
      :key="choice"
      :aria-pressed="choice === mode"
      @click="mode = choice"
    >
      <component :is="choice === 'Clean' ? ImageIcon : LockKeyhole" :size="15" />{{ choice }}
    </button>
  </div>
</template>
