import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import sharp from 'sharp'

const root = new URL('../public/', import.meta.url)
const brand = new URL('brand/', root)

test('Undertow uses standalone scalable outlines and retires the old public marks', async () => {
  const files = await readdir(root)
  assert.ok(!files.includes('seal.svg') && !files.includes('logo.svg'))
  assert.ok(!(await readdir(brand)).includes('symbol-mono.svg'))
  const variants = {
    primary: '470 140',
    horizontal: '555 100',
    compact: '470 140',
    monochrome: '470 140',
    inverse: '470 140',
    symbol: '100 100',
    small: '100 100',
    favicon: '100 100',
    'apple-touch-icon': '100 100',
  }
  for (const [variant, bounds] of Object.entries(variants)) {
    const svg = await readFile(new URL(variant + '.svg', brand), 'utf8')
    assert.ok(svg.includes('viewBox="0 0 ' + bounds + '"'), variant)
    assert.match(svg, /<path\b/)
    assert.doesNotMatch(svg, /<(image|text|script|use)\b|\b(id|href)=|url\(|data:/i)
  }
})

test('Undertow app and touch icons are square opaque PNGs at native sizes', async () => {
  for (const [name, size] of Object.entries({
    'apple-touch-icon': 180,
    app: 192,
    'app-large': 512,
  })) {
    const bytes = await readFile(new URL(name + '.png', brand))
    const { width, height, format, hasAlpha } = await sharp(bytes).metadata()
    assert.deepEqual([width, height, format, hasAlpha], [size, size, 'png', false])
  }
})
