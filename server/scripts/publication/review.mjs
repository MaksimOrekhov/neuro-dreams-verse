import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { fromApp } from '../account-stack.mjs'
import { serve } from '../../../app/scripts/studio-preview.mjs'

let bundle
async function overlays() {
  const { build } = await import(pathToFileURL(fromApp.resolve('vite')))
  const { default: vue } = await import(pathToFileURL(fromApp.resolve('@vitejs/plugin-vue')))
  const entry = resolve('../app/review.js')
  const { output } = await build({
    root: resolve('../app'),
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'silent',
    plugins: [
      vue(),
      {
        name: 'lock-screen',
        resolveId(id) {
          if (id === entry) return id
        },
        load(id) {
          if (id === entry)
            return `import {createApp,h} from 'vue'
import Overlay from './src/components/ScreenOverlay.vue'
for(const el of document.querySelectorAll('.overlay'))createApp({render:()=>h(Overlay,{mode:'Lock'})}).mount(el)`
        },
      },
    ],
    build: {
      write: false,
      rollupOptions: {
        input: entry,
        output: { entryFileNames: 'overlay.js', assetFileNames: 'overlay.css' },
      },
    },
  })
  return output.map((item) => [item.fileName, item.code ?? item.source])
}
export async function preview(report, objects) {
  bundle ??= overlays()
  const assets = new Map(await bundle)
  for (const file of report.assets) {
    const bytes = objects.get(file.url)
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
      throw Error('Preview mismatch')
    assets.set(file.url.slice(2), bytes)
  }
  const { release: r, works } = report.entry
  const cover = works.find((w) => w.id === r.cover)
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private edition review</title>
<link rel="stylesheet" href="overlay.css"><script type="module" src="overlay.js"></script>
<style>*{box-sizing:border-box}body{margin:auto;max-width:1080px;padding:24px;background:#100e18;color:#faf7ff;font:16px/1.5 system-ui}h1,h2{font:500 clamp(30px,5vw,56px) Georgia;margin:12px 0}h2{font-size:30px}small,figcaption{color:#cdb5ff}p{color:#c6bed7;margin:8px 0}header{padding:24px;background:linear-gradient(90deg,#181022f7,#18102244),url('${cover.variants.download.url}') ${cover.landscape}/cover;border-radius:22px}section{border-top:1px solid #fff2;padding:20px 0;margin-top:24px}nav,.phones{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin:20px 0}a{color:inherit;text-decoration:none}a img{display:block;width:100%;height:100px;object-fit:cover;border-radius:14px;margin-bottom:8px}figure{margin:0}.device{overflow:hidden;position:relative;container-type:inline-size;border-radius:22px;margin-bottom:8px}.device img{position:absolute}em{color:#ffd090;font-style:normal}pre{overflow-wrap:anywhere;white-space:pre-wrap}@media(max-width:640px){nav,.phones{grid-template-columns:repeat(2,1fr)}body{padding:14px}}</style>
<header><small>PRIVATE REVIEW&emsp; /&emsp; N° ${r.number}&emsp; /&emsp; ${r.theme}</small><h1>${r.title}</h1>${r.description}<p>Cover · ${cover.title}&emsp; /&emsp; ${r.publishedAt}</p></header>
<nav>${works.map((w, i) => `<a href="#work-${i}"><img alt="" src="${w.variants.preview.url}" style="object-position:${w.portrait}">${i + 1} · ${w.title}</a>`).join('')}</nav>
${works
  .map((w, i) => {
    const v = w.variants.download
    return `<section id="work-${i}"><small>WORK ${i + 1}&emsp; /&emsp; ${w.id}</small><h2>${w.title}</h2><p>${w.alt} · ${w.tags.join(', ')} · ${w.palette.join(', ')} · ${w.hair} · ${w.light}</p>
<p>Portrait ${w.portrait}&emsp; /&emsp; Landscape ${w.landscape}</p>
<div class="phones">${report.frames[i].crops
      .map((f) => {
        const ratio = 9 / Number(f.ratio.slice(2))
        return `<figure><div class="device" style="aspect-ratio:${ratio};--clock:${9.5 / ratio}cqw"><img alt="" src="${v.url}" style="width:${(100 * v.width) / f.width}%;height:${(100 * v.height) / f.height}%;left:${(-100 * f.x) / f.width}%;top:${(-100 * f.y) / f.height}%"><div class="overlay"></div></div><figcaption>${f.ratio} · ${f.width} × ${f.height}</figcaption><em>${f.clockRisk ? 'Clock risk · ' : ''}${f.undersized ? 'Below 1080 px' : ''}</em></figure>`
      })
      .join('')}</div>
${Object.entries(w.variants)
  .map(([role, file]) => `<p>${role} · ${file.width} × ${file.height} · ${file.bytes} bytes</p>`)
  .join('')}</section>`
  })
  .join(
    '',
  )}<details><summary>Public metadata</summary><pre>${JSON.stringify(report.entry, null, 2).replaceAll('<', '&lt;')}</pre></details></html>`
  assets.set('index.html', html)
  return serve(assets, r.slug)
}
