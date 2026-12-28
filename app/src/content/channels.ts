import { live, type Edition } from './live.ts'
import { publicCatalog } from './publicCatalog.ts'
import { validateDesktopCatalog } from '../desktopContract.ts'

export function desktopEnabled(value: unknown = import.meta.env?.VITE_DESKTOP_WALLPAPERS) {
  return value === 'true'
}

// Validate before projecting either stream. Publishing also checks retired
// and sample identities against the complete archive (desktop:check).
export function catalogChannels(
  history: Edition[],
  candidates: unknown[] = [],
  enabled = desktopEnabled(),
) {
  if (Array.isArray(candidates) && !candidates.length)
    return { mobile: publicCatalog(history), desktop: [] }
  validateDesktopCatalog(
    {
      works: [...live.works, ...history.flatMap((entry) => entry.works)],
      releases: [...live.releases, ...history.map((entry) => entry.release)],
    },
    candidates,
  )
  return { mobile: publicCatalog(history), desktop: enabled ? candidates : [] }
}
