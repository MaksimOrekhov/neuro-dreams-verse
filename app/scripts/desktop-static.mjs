import { readDesktopStage } from './desktop-import.mjs'

// Vite buffers emitted assets until the build succeeds. Never copy the
// staging directory: it includes private history and withdrawn objects.
export async function desktopAssets(root, emit) {
  return emitSnapshot(await readDesktopStage(root), emit)
}
export async function emitSnapshot({ snapshot, readFile }, emit) {
  const paths = new Set()
  for (const edition of snapshot.editions) {
    for (const work of edition.works) {
      for (const file of [work.thumb, work.preview, ...Object.values(work.downloads)]) {
        if (paths.has(file.path)) continue
        paths.add(file.path)
        emit('desktop/' + file.path, await readFile(file))
      }
    }
  }
  emit('desktop/catalog.json', JSON.stringify(snapshot))
}
