# Editorial catalog v1

Edit [the manifest](../app/src/content/manifest.ts). The [schema](../app/src/content/schema.ts) defines the TypeScript contract and runtime checks. Only published records belong here. Dates are calendar dates in YYYY-MM-DD format and do not schedule publication.

## Adding a release

1. Assign each new work an unused nonnegative integer ID and a lowercase hyphenated slug. Never recycle either. Keep 0–7 for the demo works. Titles and alt text may change independently. Preview links use the slug. Favorites, folders and history use the ID.
2. Set theme, search tags, palette, light, hair, tint and portrait/landscape positions (integer percentages). Optional characterId is an opaque reference reserved for future content.
3. Put files under app/public. Thumb supplies tiles, Preview supplies interactive fitting and Download supplies both the original WebP and full-resolution JPEG export. Each variant specifies a relative URL, positive integer version, WebP format, width, height and byte count. Change the URL and version when replacing a file. The eight demo works keep their original art0–art7 URLs for download and have distinct generated thumbnails and previews.
4. Give each release a permanent ID, slug and unique display number. Keep the original bookmark keys Celestial, Gothic, Nature and Myth verbatim. Choose a title, description, date, theme and swatches. List one or more distinct member IDs in editorial order and choose a cover from that list. A work can appear in more than one release of its theme.
5. Update home.featured with ordered work/release pairs and home.collections with ordered release IDs. The hero links to the specific release. Home presents the latestCount newest works, breaking date ties by ascending ID. The demo dates model two editorial batches. Collection listing ties use the display number. The grid uses publication dates and preserves member order for same-day ties inside a release. Personal views retain save or visit order.

## Verification

Run `npm run check` in app. Both direct Vite production builds and npm builds validate references, metadata and local files before bundling. V1 checks RIFF/VP8 headers, dimensions and file lengths for simple lossy WebP. This does not decode every pixel. Review images, descriptions and focal points on mobile and desktop. The second Gothic release exists only in isolated tests.

## Preparing a release

Use Node 22.22 and run commands from app. Keep source files outside the public directory and Git. Choose a still PNG, JPEG or WebP with a trustworthy color profile. Prefer at least 1440 × 3120 after orientation. A 1080 × 2340 crop at 9:19.5 without upscaling requires a minimum oriented width of 1080 px and height of 2340 px. Zooming further reduces output resolution.

```sh
npm ci
npm run media -- /path/to/scene-03.png holly-archer 1
```

The pinned sharp development dependency normalizes EXIF orientation, composites transparency over Moonlight charcoal, converts to sRGB and strips metadata. It encodes each role from the master with smart chroma subsampling and effort 5. The script decodes the results and checks color space and privacy before saving. It refuses to overwrite different bytes under an existing URL. Increment the version for replacements. Never commit private masters. Use `npm run media -- --demo` to reproduce the legacy derivatives.

| Role | Long edge limit | WebP quality | Holly Archer | Bytes |
|---|---:|---:|---:|---:|
| Thumb | 384 | 88 | 254 × 384 | 22,624 |
| Preview | 1600 (560 for legacy demos) | 91 | 1059 × 1600 | 227,994 |
| Download | Largest compatible size | 96 (legacy files untouched) | 1440 × 2176 | 558,154 |

[Shared limits](../app/src/mediaLimits.ts) allow masters up to 48,000,000 pixels. After orientation, preparation keeps the largest proportional Download within 16,000,000 pixels whose 1× crops at 9:19.5, 9:20, 9:16 and 9:18 each fit 12,000,000 pixels and 8192 px per side. All limits are inclusive. No step enlarges a source. Download is the highest-resolution published WebP and may be smaller than the private master. Reduce larger inputs to the master limit before import. If validation reports an incompatible size, rerun the media command with a higher version and import its generated metadata. The Vite production gate rejects incompatible manifests before publication.

A failed Preview leaves Original WebP available. Retry restores fitting when the preview becomes available. Original is fetched only on demand. A failed request does not enter Downloads. Native Share uses the actual exported file and offers Share now after expired activation, or Download JPG if sharing is unavailable. See [runtime behavior](architecture.md#preview-and-export).

Keep the original PNG for future edits. Inspect fine details, gradients and skin tones before publishing. The demo images have 384 × 384 thumbnails, 560 × 560 previews and 617 × 617 downloads. Their default JPG is 285 × 617.

### Worked example

The generated files live in public/media and the typed metadata lives in src/content/holly-archer-v1.assets.ts. This work currently lives only on the audit page. To publish a new collection, add this import to src/content/manifest.ts and append the respective objects to works and releases after checking ID availability.

```ts
import assets from './holly-archer-v1.assets.ts'

const work = {
  id: 8,
  slug: 'holly-archer',
  title: 'Holly Archer',
  theme: 'Myth',
  alt: 'Auburn-haired elven archer wearing holly and a gold star earring',
  tags: ['winter', 'archer', 'holly'],
  publishedAt: '2026-12-24',
  tint: '#26372e',
  portrait: '62% 30%',
  landscape: '62% 18%',
  palette: ['Green', 'Red', 'Gold'],
  hair: 'Auburn',
  light: 'Soft',
  variants: assets['holly-archer'],
} satisfies Manifest['works'][number]

const release = {
  id: 'myth-winter-01',
  slug: 'winter-court',
  number: 5,
  title: 'Winter Court',
  theme: 'Myth',
  publishedAt: '2026-12-24',
  description: 'A guardian waits beneath the holly.',
  cover: 8,
  members: [8],
  swatches: ['#26372e', '#9c231e', '#d2a452'],
} satisfies Manifest['releases'][number]
```

To feature it, add `{ work: 8, release: 'myth-winter-01' }` to home.featured and the release ID to home.collections. Retire the duplicate audit fixture once promoted. Review collection-count and ordering assertions, run `npm run check`, inspect /audit/ and compare the gallery screenshots before accepting intentional changes. Verify #/collections/winter-court and #/wallpapers?art=holly-archer. See [measurements and phone checks](hd-verification.md).
