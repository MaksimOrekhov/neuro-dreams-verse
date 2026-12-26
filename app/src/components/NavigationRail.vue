<script setup lang="ts">
import type { Account } from '../account/session'
import { ref, defineAsyncComponent } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import {
  House,
  Images,
  Layers3,
  Heart,
  ChevronsLeft,
  ChevronsRight,
  Search,
  ArrowLeft,
} from '@lucide/vue'
const AccountPanel =
  import.meta.env.DEV && import.meta.env.NDV_ACCOUNT_SYNC
    ? defineAsyncComponent(() => import('../account/AccountPanel.vue'))
    : undefined
const props = defineProps<{ viewer?: Account; page: string; searching: boolean; count: number }>()
defineEmits<{ navigate: [name: string]; search: [] }>()
const searchTrigger = ref<HTMLButtonElement>()
defineExpose({ focusSearch: () => searchTrigger.value?.focus() })
const compact = defineModel<boolean>('compact', { required: true })
const tablet = useMediaQuery('(min-width:800px) and (max-width:1199px)')
const sections = { Home: House, Wallpapers: Images, Collections: Layers3, Favorites: Heart }
</script>

<template>
  <div class="rail" :class="{ compact: tablet || compact, searching, accounts: viewer }">
    <header>
      <a
        class="brand"
        href="#/home"
        aria-label="NeuroDreamsVerse"
        @click.exact.prevent="$emit('navigate', 'Home')"
      >
        <img src="/logo.svg" alt="" />
        <strong>NeuroDreams<span>Verse</span></strong>
      </a>
      <button
        ref="searchTrigger"
        class="icon mobile"
        :aria-label="searching ? 'Close search' : 'Search'"
        @click="$emit('search')"
      >
        <ArrowLeft v-if="searching" /><Search v-else />
      </button>
      <button
        class="icon fold"
        :aria-label="compact ? 'Expand sidebar' : 'Collapse sidebar'"
        :aria-expanded="!compact"
        aria-controls="sections"
        @click="compact = !compact"
      >
        <ChevronsRight v-if="compact" /><ChevronsLeft v-else />
      </button>
    </header>
    <nav
      id="sections"
      aria-label="Main navigation"
      :style="{ '--slot': Object.keys(sections).indexOf(props.page) }"
    >
      <div class="marker" aria-hidden="true"></div>
      <div class="eyebrow">Library</div>
      <a
        v-for="(icon, name) in sections"
        :key="name"
        :href="'#/' + name.toLowerCase()"
        :aria-label="name === 'Favorites' && count ? name + ' ' + count : name"
        :title="name"
        :aria-current="page === name ? 'page' : undefined"
        @click.exact.prevent="$emit('navigate', name)"
      >
        <component :is="icon" /><span>{{ name }}</span>
        <small v-if="name === 'Favorites' && count" :key="count">{{ ' ' + count }}</small>
      </a>
    </nav>
    <AccountPanel v-if="viewer && AccountPanel" :account="viewer" :compact="tablet || compact" />
  </div>
</template>

<style scoped>
header,
.brand,
nav,
nav a {
  display: flex;
  align-items: center;
}
header {
  height: 70px;
  justify-content: space-between;
  margin: 0 var(--gutter);
}
.brand {
  gap: 9px;
  white-space: nowrap;
  letter-spacing: -0.05em;
  font-size: 18px;
}
.brand img {
  width: 34px;
  height: 34px;
  filter: drop-shadow(0 0 8px #c099ff42);
}
.brand span {
  color: var(--accent);
}
.fold,
.eyebrow,
nav small {
  display: none;
}
nav {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  z-index: 5;
  background: #14121ef0;
  backdrop-filter: blur(24px);
  border-top: 1px solid var(--line);
  padding-bottom: env(safe-area-inset-bottom);
}
nav a {
  color: var(--muted);
  flex: 1;
  position: relative;
  flex-direction: column;
  gap: 6px;
  justify-content: center;
  min-height: 66px;
  font-size: 11px;
  font-weight: 500;
  transition:
    background var(--motion),
    color var(--motion);
}
nav a[aria-current] {
  color: var(--accent);
}
nav a[aria-current] svg {
  filter: drop-shadow(0 0 8px #bd9eff80);
  fill: #ac8bff24;
}
@media (min-width: 800px) {
  .mobile {
    display: none;
  }
  .rail {
    position: sticky;
    top: 0;
    width: 254px;
    flex-shrink: 0;
    height: 100dvh;
    transition: width var(--motion);
    z-index: 4;
    background: var(--surface);
    border-right: 1px solid var(--line);
  }
  .accounts nav {
    max-height: calc(100dvh - 180px);
  }
  .rail::before {
    content: '';
    position: absolute;
    inset: auto 0 0;
    height: clamp(0px, 100dvh - 370px, 452px);
    background: url('/moonlit-valley.webp') center 62% / cover;
    mask-image: linear-gradient(transparent, #000 32%);
    transition: opacity var(--motion);
  }
  header {
    margin: 0 22px;
    height: 90px;
  }
  .brand {
    font-size: 18px;
  }
  .brand img {
    width: 36px;
    height: 36px;
  }
  .fold {
    position: absolute;
    right: -16px;
    top: 30px;
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    box-shadow: 0 3px 14px #0004;
    color: #d5cbe6;
    background: #221e30;
    border: 1px solid #ffffff20;
  }
  .fold::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  .fold:hover {
    background: #433558;
  }
  .fold svg {
    width: 17px;
    height: 17px;
  }
  nav {
    position: relative;
    inset: auto;
    background: none;
    border: 0;
    backdrop-filter: none;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 48px 16px 0;
    overflow: auto;
    max-height: calc(100dvh - 90px);
  }
  nav a {
    justify-content: flex-start;
    flex-direction: row;
    gap: 14px;
    min-height: 49px;
    flex: none;
    border-radius: 14px;
    padding: 0 15px;
    font-size: 14px;
    white-space: nowrap;
  }
  nav a:hover {
    color: white;
    background: #ffffff08;
  }
  nav a[aria-current] {
    background: linear-gradient(100deg, #a47dea30, #9676cc0e);
    color: #e1ceff;
  }
  .marker {
    position: absolute;
    top: 62px;
    left: 16px;
    transform: translateY(calc(var(--slot) * 55px));
    width: 3px;
    height: 21px;
    border-radius: 5px;
    background: var(--accent);
    box-shadow: 0 0 14px #b08bfa88;
  }
  nav small {
    display: block;
    margin-left: auto;
    font-size: 12px;
  }
  nav .eyebrow {
    position: absolute;
    top: 15px;
    left: 31px;
    color: #958da8;
    display: block;
  }
  .compact {
    width: 82px;
  }
  .compact::before {
    opacity: 0;
  }
  .compact strong,
  .compact nav span,
  .compact small,
  .compact .eyebrow {
    display: none;
  }
  .compact .brand img {
    margin-left: 1px;
  }
}
@media (min-width: 800px) and (max-width: 1199px) {
  /* No expanded state here. Reserve the rail before the media query watcher runs. */
  .rail {
    width: 82px;
    transition: none;
  }
  .fold {
    display: none;
  }
}
@media (max-width: 799px) {
  .accounts header {
    padding-right: 44px;
  }
  .accounts .brand {
    font-size: clamp(14px, 4.2vw, 18px);
    gap: 5px;
  }
  .accounts .brand img {
    width: 28px;
    height: 28px;
  }
  .searching .brand {
    visibility: hidden;
  }
  .searching header {
    justify-content: flex-end;
  }
  .searching .mobile {
    position: absolute;
    left: var(--gutter);
    top: 14px;
  }
  .marker {
    position: absolute;
    top: 0;
    left: 0;
    width: 25%;
    transform: translateX(calc(var(--slot) * 100%));
    display: grid;
    justify-items: center;
  }
  .marker::before {
    content: '';
    width: 32px;
    height: 2px;
    background: var(--accent);
    border-radius: 8px;
  }
}
.marker {
  transition: transform var(--motion);
  pointer-events: none;
}
nav a svg {
  transition:
    color var(--motion),
    filter var(--motion);
}
nav small {
  animation: reveal var(--motion);
}
nav a:active svg {
  scale: 0.92;
}
nav a:focus-visible {
  outline-offset: -3px;
}
</style>
