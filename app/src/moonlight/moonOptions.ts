export interface MoonOption {
  value: string
  label: string
  detail?: string
  description?: string
  group?: string
  keywords?: string
  color?: string
  disabled?: boolean
}

export function asOptions(labels: string[]): MoonOption[] {
  return labels.map((label) => ({ value: label, label }))
}

export interface MoonMenuProps {
  label: string
  options: MoonOption[]
  searchable?: boolean
  searchPlaceholder?: string
  recent?: string[]
  sheet?: boolean
}

export function groupOptions(options: MoonOption[], query: string, recent: string[] = []) {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const groups = new Map<string, MoonOption[]>()
  function append(group: string, option: MoonOption) {
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(option)
  }
  const pinned = new Set(tokens.length ? [] : recent)
  // Keep the ungrouped recommendations above the history.
  if (!tokens.length && options.some((item) => !item.group && !pinned.has(item.value)))
    groups.set('', [])
  for (const id of pinned) {
    const option = options.find((item) => item.value === id)
    if (option) append('Recently used', option)
  }
  // Search without a manufacturer should still select the exact device on Enter.
  const key = tokens.join('')
  const exact =
    key &&
    options.find((item) => {
      const label = item.label.toLowerCase().replace(/\s+/g, '')
      return (
        label === key ||
        (!!item.group && label === item.group.toLowerCase().replace(/\s+/g, '') + key)
      )
    })
  if (exact) append(exact.group ?? '', exact)
  for (const item of options) {
    if (item === exact) continue
    if (pinned.has(item.value)) continue
    if (tokens.length) {
      const match = [item.label, item.group, item.keywords, item.detail].join(' ').toLowerCase()
      if (!tokens.every((token) => match.includes(token))) continue
    }
    append(item.group ?? '', item)
  }
  return Array.from(groups, ([name, items]) => ({ name, items }))
}
