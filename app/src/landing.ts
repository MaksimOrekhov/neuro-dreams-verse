import './theme.css'
import { createPages } from './landingApp'
const { landing } = createPages()
landing(document.querySelector<HTMLElement>('#app')!.dataset.path!).mount('#app')
