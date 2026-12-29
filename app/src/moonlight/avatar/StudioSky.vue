<script setup lang="ts">
defineProps<{ src: string }>()
// Fixed constellation. Opening another artwork only changes the light behind it.
let seed = 4291
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const stars = Array.from({ length: 86 }, () => ({
  left: rand() * 97 + '%',
  top: rand() * 99 + '%',
  opacity: 0.16 + rand() * 0.63,
  width: rand() * 1.75 + 0.7 + 'px',
}))
</script>
<template>
  <div class="studio-sky" aria-hidden="true">
    <img alt="" :src="src" fetchpriority="low" />
    <div v-once><i v-for="(style, i) in stars" :key="i" :style="style"></i></div>
  </div>
</template>
<style scoped>
.studio-sky {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: -1;
  background:
    radial-gradient(
      ellipse 52% 83% at 31% 42%,
      color-mix(in srgb, var(--light) 52%, transparent),
      transparent 82%
    ),
    radial-gradient(ellipse 70% 72% at 87% 35%, var(--night), transparent), var(--base);
  overflow: hidden;
}
img {
  position: absolute;
  inset: -8% auto auto -10%;
  width: 82%;
  height: 116%;
  object-fit: cover;
  object-position: center 21%;
  filter: blur(50px) saturate(135%);
  opacity: 0.28;
  mask-image: radial-gradient(ellipse 49% 47%, black 16%, transparent 100%);
}
.studio-sky > div {
  position: absolute;
  inset: var(--head) 39% 0 0;
  mask-image: linear-gradient(to right, #000 73%, transparent);
}
i {
  position: absolute;
  aspect-ratio: 1;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 0 5px 1px var(--ink);
}
@media (max-width: 950px) {
  .studio-sky {
    background:
      radial-gradient(
        ellipse 96% 59% at 50% 29%,
        color-mix(in srgb, var(--light) 61%, transparent),
        transparent 82%
      ),
      linear-gradient(var(--night), var(--base) 78%);
  }
  img {
    top: -12%;
    left: 0;
    width: 100%;
    height: 82%;
    opacity: 0.27;
  }
  .studio-sky > div {
    inset: var(--head) 0 35%;
    mask-image: linear-gradient(black, transparent);
  }
}
</style>
