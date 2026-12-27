import './moonlight/global.css'
import './moonlight/tokens.css'
import './moonlight/app.css'
import './moonlight/motion.css'
import { createPages } from './landingApp'

const host = document.querySelector<HTMLElement>('#app')!
const { landing } = createPages()
void landing(host.dataset.path!).then((app) => {
  app.mount(host)
  host.dataset.hydrated = 'true'
})
