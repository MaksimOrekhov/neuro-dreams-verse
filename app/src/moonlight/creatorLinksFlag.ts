// Set VITE_CREATOR_LINKS=true at build time to publish both profile links.
// Only the local Playwright fixture can toggle them without rebuilding.
export const creatorLinksEnabled =
  import.meta.env.MODE === 'regression' && location.hostname === '127.0.0.1'
    ? new URLSearchParams(location.search).get('creatorLinks') === 'true'
    : import.meta.env.VITE_CREATOR_LINKS === 'true'
