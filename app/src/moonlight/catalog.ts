import { selectDeck } from './deckSelection'
import { shallowReactive, shallowRef, watch } from 'vue'
import { snapshot } from '../snapshot'
import type { Wallpaper } from '../catalog'
import type { Release } from '../content/schema'

export type Collection = Release
export type Work = Wallpaper & {
  thumb: string
  full: string
  width: number
  height: number
  bytes: number
}

// Stable view lists allow existing pages to follow a change of publication.
// The provider owns validation, versions, membership, caching and ordering.
export const works = shallowReactive<Work[]>([])
export const collections = shallowReactive<Collection[]>([])
export const deck = shallowReactive<Work[]>([])
export const artOrder = shallowRef<number[]>([])
const index = shallowReactive(new Map<number, Work>())
export const byId = (id: number) => index.get(id) ?? works[0]
export const series = (w: Work) =>
  collections.find((c) => c.members.includes(w.id)) ?? collections[0]

let selectedDay: number | undefined
export function refreshDeck() {
  const day = Math.floor(Date.now() / 86400000)
  if (day === selectedDay) return
  const { homeOrder, featured } = snapshot.value
  const ids = selectDeck(
    homeOrder.map((w) => w.id),
    collections,
    featured.map((w) => w.id),
    day,
  )
  deck.splice(0, deck.length, ...ids.map((id) => index.get(id)!))
  selectedDay = day
}

watch(
  snapshot,
  (current) => {
    const entries = current.artworks.map((w) => {
      const { thumb, download } = w.variants
      return {
        ...w,
        thumb: thumb.url,
        full: download.url,
        width: download.width,
        height: download.height,
        bytes: download.bytes,
      }
    })
    index.clear()
    for (const w of entries) index.set(w.id, w)
    works.splice(0, works.length, ...entries)
    // A publication date has day precision. Show the newest edition first on a shared day.
    const newest = [...current.releases].sort(
      (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.number - a.number,
    )
    collections.splice(0, collections.length, ...newest)
    selectedDay = undefined
    refreshDeck()
    artOrder.value = artOrder.value.filter((id) => index.has(id))
  },
  { immediate: true, flush: 'sync' },
)
