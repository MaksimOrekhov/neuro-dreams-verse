// Take a moving window in a stable shuffle. For an unchanged pool larger
// than the window, adjacent UTC days always include a different set.
function rotate(pool: number[], day: number, count: number) {
  let seed = 0x9e3779b9
  for (let i = pool.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const j = Math.floor((seed / 2 ** 32) * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return Array.from({ length: count }, (_, i) => pool[(day * count + i) % pool.length])
}

export function selectDeck(
  order: number[],
  releases: { members: number[] }[],
  featured: number[],
  day: number,
) {
  const available = new Set(order)
  if (available.size <= 12) return [...available]
  const picked: number[] = []
  const latest = releases[0]?.members ?? []
  const priority = new Set(featured)
  for (const id of [...latest.filter((id) => priority.has(id)), ...latest]) {
    if (available.delete(id)) picked.push(id)
    if (picked.length === 4) break
  }
  const target = picked.length + 4
  const older = releases.slice(1).map((group) => group.members.values())
  while (picked.length < target) {
    const start = picked.length
    for (const group of older) {
      for (const id of group) {
        if (available.delete(id)) {
          picked.push(id)
          break
        }
      }
      if (picked.length === target) break
    }
    if (picked.length === start) break
  }
  return [...picked, ...rotate([...available], day, 12 - picked.length)]
}
