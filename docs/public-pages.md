# Public wallpapers and collections

Run `npm run build` in app. Both this and the Pages workflow invoke Vite.
The production plugin adds a landing entry and compiles the same Vue tree for
Node into ignored build scratch space. Vue renders each document sequentially.
Only the browser bundle, HTML, sitemap and JPEGs go to the static host alongside
the existing gallery. No server runtime or SPA rewrite is required.

The browser hydrates the rendered tree with createSSRApp. The first render
defers local bookmark state until mount. Ordinary links change documents, so
each navigation replaces the entire head. Preview uses the existing dialog,
Pinia library, cropper and JPG export. A history entry tracks the open dialog,
and cycling replaces that entry. Shared links never serialize the history state.
The original hash router still serves the gallery, filters and personal views.
Regression fixtures and Studio's isolated preview build keep their own inputs.

## Publishing

Public paths come from publicCatalog and permanent slugs. A work has one
owning edition. Another edition may reference its ID in members without
copying its assets. Only new IDs must follow works order. Repeated featured
IDs resolve to the newest edition. This does not add a Studio selection UI.
Keep retired IDs reserved. Follow the [publishing guide](publishing.md).
Remove withdrawn source assets with their records. Asset validation rejects
leftovers. Vite empties dist on each standard production build.

Use the existing project URL by default. To switch to a domain root, set
`VITE_PUBLIC_SITE=https://example.org/` at build time, including the final slash.
Landing pages sit exactly two directories below that root. Their relative
HTML base resolves media, navigation, scripts and styles under either mount.
The sitemap lists the gallery root and published documents only.
[Google sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
calls for absolute URLs. Only a root build emits robots.txt because a project
directory cannot set the [host policy](https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt).

## Social previews

Wallpaper cards use the editorial landscape position applied to the available
vertical crop range. At 1200 × 600 the four launch portraits retain their eyes
and recognizable details at feed size. The full portrait treatment preserves
more costume detail but reduces face size. The type treatment repeats the
title that a viewer may already see in the link preview. Collections place
the cover between two members when available. JPEG outputs use preview
derivatives, omit source metadata and include a digest of the final bytes.
Check new focal points before release. A changed image URL cannot force a
platform to fetch page metadata again.

[Open Graph](https://ogp.me/) image properties follow the image tag.
[ImageObject](https://schema.org/ImageObject) identifies the actual portrait
and [CollectionPage](https://schema.org/CollectionPage) lists member pages.
There is no single breadcrumb hierarchy for shared works. No author, license,
rating or download totals are inferred. X uses twitter:card summary_large_image.
The [legacy X reference](https://developer.x.com/en/docs/x-for-websites/cards/overview/summary-card-with-large-image)
redirected to general documentation during development. Treat size and crop
as design choices. Local simulations do not verify crawler access, cache
expiry or the live X composer. After deployment inspect a draft without posting.

## Verification

Run `npm run check` and `node --experimental-strip-types ../scripts/acceptance-pages.mjs`
from app. For manual checks use `node scripts/static.mjs` and open
http://127.0.0.1:4191/neuro-dreams-verse/sitemap.xml or the root sitemap.
Unknown documents return 404. Browser checks cover both mounts, no-script
links, history, sharing, keyboard, axe and export. The lifecycle test renders
temporary editions without touching published.json. Build timings report
image processing and HTML separately. Peak RSS includes Vite itself.
