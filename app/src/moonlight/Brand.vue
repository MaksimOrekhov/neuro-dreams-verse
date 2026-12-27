<script lang="ts">
let introduced = false
</script>

<script setup lang="ts">
defineOptions({ name: 'MoonBrand' })
import { onMounted, ref } from 'vue'
const { variant = 'horizontal' } = defineProps<{
  variant?: 'horizontal' | 'compact' | 'symbol' | 'monochrome'
}>()
const enter = ref(false)
onMounted(() => {
  if (!introduced && variant === 'horizontal') enter.value = introduced = true
})
</script>

<template>
  <img
    class="crescent"
    :class="[variant, { enter }]"
    width="38"
    height="38"
    :src="variant === 'monochrome' ? './brand/symbol-mono.svg' : './seal.svg'"
    :alt="variant === 'symbol' ? 'NeuroDreamsVerse' : ''"
  />
  <span v-if="variant !== 'symbol'" :class="{ compact: variant === 'compact' }"
    >NeuroDreamsVerse</span
  >
</template>

<style scoped>
.crescent {
  width: 38px;
  height: auto;
  flex: none;
}
span {
  white-space: nowrap;
  letter-spacing: -0.039em;
  font-weight: 630;
}
span.compact {
  font-size: 18px;
}
.crescent.compact {
  width: 32px;
}
@media (max-width: 740px) {
  .crescent {
    width: 32px;
  }
}
@media (max-width: 360px) {
  .crescent.horizontal {
    width: 28px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .enter {
    animation: rise 0.56s var(--ease) both;
  }
  @keyframes rise {
    from {
      opacity: 0.52;
      transform: translateY(3px) rotate(-13deg);
    }
  }
}
</style>
