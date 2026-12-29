import type { Work } from '../catalog'
import type { History } from './model'

export interface Scene {
  image: HTMLImageElement
  work: Work
  history: History
  palette: readonly string[]
}
