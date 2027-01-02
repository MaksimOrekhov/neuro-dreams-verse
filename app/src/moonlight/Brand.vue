<script setup lang="ts">
defineOptions({ name: 'MoonBrand' })
defineProps<{
  variant?: 'primary' | 'horizontal' | 'compact' | 'symbol' | 'small' | 'monochrome' | 'inverse'
  width?: number
  color?: string
  decorative?: boolean
}>()
</script>

<template>
  <span
    class="undertow"
    :class="variant ?? 'horizontal'"
    :role="decorative ? undefined : 'img'"
    :aria-label="decorative ? undefined : 'NeuroDreams Verse'"
    :aria-hidden="decorative || undefined"
    :style="{ width: width == null ? undefined : width + 'px', color }"
  />
</template>

<style scoped>
/* Vite resolves these public URLs relative to the emitted stylesheet on Pages. */
.undertow {
  display: block;
  flex: none;
  width: 235px;
  max-width: 100%;
  aspect-ratio: 470 / 140;
  background-color: currentColor;
  mask: var(--undertow-art) center / contain no-repeat;
}
.primary {
  --undertow-art: url('/brand/primary.svg');
}
.horizontal {
  --undertow-art: var(--header-art, url('/brand/horizontal.svg'));
  width: var(--header-width, clamp(206px, 16.67vw, 288px));
  aspect-ratio: var(--header-ratio, 555 / 100);
}
.compact {
  --undertow-art: url('/brand/compact.svg');
  width: 155px;
}
.symbol,
.small {
  aspect-ratio: 1;
}
.symbol {
  --undertow-art: url('/brand/symbol.svg');
  width: 38px;
}
.small {
  --undertow-art: url('/brand/small.svg');
  width: 24px;
}
.monochrome {
  --undertow-art: url('/brand/monochrome.svg');
}
.inverse {
  --undertow-art: url('/brand/inverse.svg');
  color: #070910;
}
@media (forced-colors: active) {
  .undertow {
    forced-color-adjust: none;
    background-color: CanvasText;
  }
}
</style>
