import sharp, { type Sharp, type OverlayOptions } from 'sharp'
import { join } from 'node:path'
import type { Wallpaper } from '../src/catalog.ts'
import { atmosphere } from '../src/atmosphere.ts'

export async function card(dir: string, works: Wallpaper[], style: 'A' | 'B' | 'C' = 'B') {
  const first = works[0]
  const input = (work: Wallpaper) => sharp(join(dir, work.src))
  const finish = (frame: Sharp) => frame.jpeg({ quality: 90, mozjpeg: true }).toBuffer()
  if (style === 'A') {
    const { width, height } = first.variants.preview
    const crop = Math.min(height, Math.round(width / 2))
    const top = Math.round(((height - crop) * parseInt(first.landscape.split(' ')[1])) / 100)
    return finish(input(first).extract({ left: 0, top, width, height: crop }).resize(1200, 600))
  }
  const bg = await input(first)
    .resize(1200, 600)
    .blur(65)
    .modulate({ brightness: 0.35 })
    .png()
    .toBuffer()
  const layers: OverlayOptions[] = [
    {
      input: Buffer.from(
        `<svg width="1200" height="600"><linearGradient id="t"><stop stop-color="${atmosphere(first)}"/><stop offset="1" stop-color="#090611"/></linearGradient><rect width="1200" height="600" fill="url(#t)" opacity=".55"/></svg>`,
      ),
    },
  ]
  const count = Math.min(3, works.length)
  const cell = Math.floor(1200 / count)
  const panels = works.slice(0, count)
  if (count === 3) panels.unshift(panels.splice(1, 1)[0])
  for (const [i, w] of panels.entries()) {
    const { data, info } = await input(w)
      .resize(cell - 4, 600, { fit: 'inside' })
      .png()
      .toBuffer({ resolveWithObject: true })
    layers.push({
      input: data,
      top: Math.floor((600 - info.height) / 2),
      left: style === 'C' ? 110 : Math.floor(i * cell + (cell - info.width) / 2),
    })
  }
  if (style === 'C') {
    const lines = first.title.split(' ').reduce(
      (lines, word) => {
        if (lines.at(-1)!.length + word.length > 13) lines.push(word)
        else lines[lines.length - 1] = (lines.at(-1) + ' ' + word).trim()
        return lines
      },
      [''],
    )
    layers.push({
      input: Buffer.from(
        `<svg width="1200" height="600"><g fill="#faf7ff" font-family="Georgia" font-size="68">${lines.map((s, i) => `<text x="560" y="${305 + (i - lines.length / 2) * 80}">${s}</text>`).join('')}</g><text x="564" y="458" fill="#cfb8ff" font-family="Arial" font-size="19" letter-spacing="5">NEURODREAMSVERSE</text></svg>`,
      ),
    })
  }
  return finish(sharp(bg).composite(layers))
}
