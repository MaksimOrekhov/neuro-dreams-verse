import { createApp } from 'vue'
import LocalIdentity from './LocalIdentity.vue'
import './theme.css'
if (import.meta.env.DEV && import.meta.env.VITE_CATALOG_MODE === 'api')
  createApp(LocalIdentity).mount('#app')
