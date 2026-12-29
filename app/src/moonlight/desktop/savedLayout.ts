export type Layout = 'masonry' | 'justified' | 'landscape'
type Box = { left: number; top: number; width: number; height: number }

// Reserve both image and caption before any thumbnail decodes. Keep the
// source order for tabbing, navigation and screen readers in every layout.
export function arrange(ratios: number[], width: number, layout: Layout, compact: boolean) {
  const boxes: Box[] = []
  const gap = (width < 530 ? 14 : width < 980 ? 20 : 26) - (compact ? 6 : 0)
  const caption = 82
  const step = gap + caption
  if (!width || !ratios.length) return { boxes, height: 0 }
  if (layout !== 'justified') {
    const masonry = layout === 'masonry'
    const columns = masonry
      ? (width < 550 ? 2 : 3) + Number(compact && width >= 440)
      : Math.max(1, Math.floor((width + gap) / (compact ? 255 : 310)))
    const w = (width - gap * (columns - 1)) / columns
    const heights = Array<number>(columns).fill(0)
    ratios.forEach((aspect, i) => {
      const col = masonry ? heights.indexOf(Math.min(...heights)) : i % columns
      const top = !masonry && !col ? Math.max(...heights) : heights[col]
      if (!masonry && !col) heights.fill(top)
      const height = w / aspect
      boxes.push({ left: col * (w + gap), top, width: w, height })
      heights[col] = top + height + step
    })
    return { boxes, height: Math.max(...heights) - gap }
  }

  // Minimize deviations from a comfortable row height across the whole
  // sequence, penalizing empty space and avoiding a giant orphan at the end.
  const target = (width < 970 ? 230 : 295) * (compact ? 0.79 : 1)
  const costs = Array<number>(ratios.length + 1).fill(Infinity)
  costs[ratios.length] = 0
  const rows: { end: number; height: number }[] = []
  for (let i = ratios.length - 1; i >= 0; i--) {
    let sum = 0
    let narrowest = Infinity
    for (let j = i; j < Math.min(i + 10, ratios.length); j++) {
      sum += ratios[j]
      narrowest = Math.min(narrowest, ratios[j])
      const natural = (width - gap * (j - i)) / sum
      const height = Math.min(natural, target * 1.35)
      if (j > i && height * narrowest < 123) break
      const cost =
        ((height - target) / target) ** 2 + (1 - height / natural) ** 2 * 2 + 0.09 + costs[j + 1]
      if (cost < costs[i]) {
        costs[i] = cost
        rows[i] = { end: j + 1, height }
      }
    }
  }
  let top = 0,
    i = 0
  while (i < ratios.length) {
    const { end, height } = rows[i]
    let left = 0
    for (; i < end; i++) {
      const w = ratios[i] * height
      boxes.push({ left, top, width: w, height })
      left += w + gap
    }
    top += height + step
  }
  return { boxes, height: top - gap }
}
