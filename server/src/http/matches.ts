export function matches(header: string | undefined, tag: string) {
  if (!header) return false
  if (header.trim() === '*') return true
  // Commas inside quoted opaque tags are not list delimiters.
  return [...header.matchAll(/(?:^|,)\s*(?:W\/)?("[^"]*")\s*(?=,|$)/g)].some(
    (match) => match[1] === tag,
  )
}
