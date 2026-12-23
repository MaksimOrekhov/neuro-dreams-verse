import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createGalleryRouter } from './router'
import App from './App.vue'
import './theme.css'

const router = createGalleryRouter()
const app = createApp(App).use(createPinia()).use(router)
void router.isReady().then(() => app.mount('#app'))
