<script setup lang="ts">
import { ref } from 'vue'
import { Search, X } from '@lucide/vue'
defineProps<{ placeholder?: string }>()
const value = defineModel<string>({ required: true })
const field = ref<HTMLInputElement>()
function focus() {
  field.value?.focus()
}
defineExpose({ focus })
</script>
<template>
  <div class="search" role="search">
    <Search />
    <input
      ref="field"
      v-model="value"
      type="search"
      autocomplete="off"
      spellcheck="false"
      :aria-label="placeholder || 'Search wallpapers'"
      :placeholder="placeholder || 'Search wallpapers…'"
      @keydown.esc="value = ''"
    />
    <button
      v-if="value"
      class="icon"
      aria-label="Clear search"
      @click="
        value = ''
        focus()
      "
    >
      <X />
    </button>
  </div>
</template>
<style scoped>
.search {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 46px;
  padding: 0 4px 0 16px;
  background: #ffffff06;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: var(--pill);
  transition:
    background var(--motion),
    border-color var(--motion),
    box-shadow var(--motion);
}
.search:focus-within {
  color: var(--accent);
  background: #201c2b;
  border-color: #bfa0fc;
  box-shadow: 0 0 0 4px #ac85ff14;
}
.search input {
  appearance: none;
  outline: none;
  width: 100%;
  height: 100%;
  min-width: 0;
  color: var(--text);
  font-size: 16px;
}
input::placeholder {
  color: #ada6bf;
}
input::-webkit-search-cancel-button {
  appearance: none;
}
svg {
  width: 18px;
  height: 18px;
}
@media (min-width: 800px) {
  .search {
    width: 326px;
  }
  .search input {
    font-size: 14px;
  }
}
</style>
