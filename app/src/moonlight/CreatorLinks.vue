<script setup lang="ts">
import { ArrowUpRight } from '@lucide/vue'
</script>

<template>
  <div class="creator-links" role="region" aria-label="More from NeuroDreams">
    <span>More from <em>NeuroDreams</em></span>
    <div class="profiles">
      <a href="https://x.com/NeuroDreamsMG" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path
            d="M2 2h6.6l5.2 7.1L20 2h2.1l-7.3 8.4L23 22h-6.6l-5.7-7.9L3.8 22H1.6l8.1-9.2L2 2Zm3 1.6L17.2 20.4H20L7.8 3.6H5Z"
          />
        </svg>
        Follow on X <ArrowUpRight aria-hidden="true" />
      </a>
      <a href="https://www.patreon.com/cw/NeuroDreams" target="_blank" rel="noopener noreferrer">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path
            d="M21.9 8.4C21.9 3.8 17.8 1 12.6 1 6 1 2.2 5.2 2.2 12.6c0 5 1.5 10.4 4.7 10.4 2.5 0 3-3.1 4.4-5.4 1.2-2 2.6-2.5 5.2-3.3 3.4-1 5.4-2.6 5.4-5.9Z"
          />
        </svg>
        Patreon <ArrowUpRight aria-hidden="true" />
      </a>
    </div>
  </div>
</template>

<style scoped>
.creator-links {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 14px 28px;
  padding: clamp(22px, 3vw, 40px) 0;
  background: linear-gradient(90deg, transparent, #0b0917c9 24% 76%, transparent);
  border-top: 1px solid var(--line);
  text-align: center;
}
.creator-links > span {
  font:
    500 clamp(23px, 2vw, 29px)/1.1 Dream,
    serif;
}
em {
  color: var(--ink);
}
.profiles {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 10px;
}
a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 16px;
  font:
    600 14px/1.3 Sans,
    sans-serif;
  color: var(--text);
  background: #ffffff08;
  border: 1px solid var(--line);
  border-radius: 999px;
}
a:hover,
a:focus-visible {
  border-color: var(--ink);
  color: var(--ink);
  background: #ffffff10;
}
svg {
  width: 16px;
  height: 16px;
}
svg:last-child {
  width: 14px;
  height: 14px;
  color: var(--faint);
}
@media (max-width: 820px) {
  .creator-links {
    background: linear-gradient(90deg, transparent, #0b0917d9 12% 88%, transparent);
  }
}
@media (max-width: 420px) {
  .profiles {
    gap: 8px;
  }
  a {
    font-size: 13px;
    gap: 6px;
    padding: 0 12px;
  }
}
</style>
