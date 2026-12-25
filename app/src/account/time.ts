export function syncTime(value: number | undefined, now: number) {
  if (!value || value < 0 || value > now + 120000 || !Number.isFinite(new Date(value).getTime()))
    return
  const date = new Date(value),
    today = new Date(now)
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const days = (day(today) - day(date)) / 86400000
  const minutes = Math.floor((now - value) / 60000)
  const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
  const label =
    minutes < 1
      ? 'Just now'
      : days >= 7
        ? new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(date)
        : days === 1
          ? 'Yesterday'
          : days > 1
            ? relative.format(-days, 'day')
            : minutes < 60
              ? relative.format(-minutes, 'minute')
              : relative.format(-Math.floor(minutes / 60), 'hour')
  return {
    label,
    iso: date.toISOString(),
    full: new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'long' }).format(date),
  }
}
