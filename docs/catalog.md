# Editorial catalog v1

Edit [the manifest](../app/src/content/manifest.ts). The [schema](../app/src/content/schema.ts) defines the TypeScript contract and runtime checks. Only published records belong here. Dates are calendar dates in YYYY-MM-DD format and do not schedule publication.

## Adding a release

1. Assign each new work an unused nonnegative integer ID and a lowercase hyphenated slug. Never recycle either. Keep 0–7 for the demo works. Titles and alt text may change independently. Preview links use the slug. Favorites, folders and history use the ID.
2. Set theme, search tags, palette, light, hair, tint and portrait/landscape positions (integer percentages). Optional characterId is an opaque reference reserved for future content.
3. Put files under app/public. Supply thumb for tiles, preview for fitting and JPEG cropping, and download for original WebP links and their size labels. Each variant specifies a relative URL, positive integer version, WebP format, width, height and byte count. Change the URL and version when replacing a file. The eight demo works reuse their respective 617 × 617 WebP for all three roles.
4. Give each release a permanent ID, slug and unique display number. Keep the original bookmark keys Celestial, Gothic, Nature and Myth verbatim. Choose a title, description, date, theme and swatches. List one or more distinct member IDs in editorial order and choose a cover from that list. A work can appear in more than one release of its theme.
5. Update home.featured with ordered work/release pairs and home.collections with ordered release IDs. The hero links to the specific release. Home presents the latestCount newest works, breaking date ties by ascending ID. The demo dates model two editorial batches. Collection listing ties use the display number. The grid uses publication dates and preserves member order for same-day ties inside a release. Personal views retain save or visit order.

## Verification

Run `npm run check` in app. Both direct Vite production builds and npm builds validate references, metadata and local files before bundling. V1 checks RIFF/VP8 headers, dimensions and file lengths for simple lossy WebP. This does not decode every pixel. Review images, descriptions and focal points on mobile and desktop. The second Gothic release exists only in isolated tests.
