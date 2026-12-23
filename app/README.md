# Moonlight UI

See [application architecture](../docs/architecture.md) for routes, Pinia, storage and cross-tab Undo.

The Vue source lives in app. Use Node 22.12 or newer and run npm ci, then npm run dev.
Run npm run build to type-check and create app/dist. Run node publish.mjs from app
to refresh the GitHub Pages root, then commit the source and build together.
Keep the previous hashed CSS and JS until cached HTML expires.

## Design rules

- theme.css defines canvas, surface, text, muted, accent, divider, radius, gutter and motion tokens.
- Use DM Sans for navigation and controls, Cormorant for artwork and section titles.
- Use Lucide icons with accessible button labels. Use .icon for round controls, .glass for overlays and .primary for the main action.
- Reuse SearchField, FavoriteButton and WallpaperPreview. Use the Reka single-select toggle group for filters.
- The hero owns stable controls outside Embla. Respect reduced motion, pauses, manual selection and the 7-second interval.
- Use the native focus ring replacement on the search wrapper only. Other focus indicators must remain visible.

## Check before deploying

At 320, 390, 768 and 1366 px, check keyboard focus, sticky navigation, filtering, empty favorites, and the preview.
Compare the position of Preview across the longest and shortest slide titles. Confirm pause, resume, swipe, and no movement under the open dialog.
Check sidebar persistence at 960 px and above. Verify links under the GitHub Pages subpath.

## Library storage and recovery (NDV-014)

Run `node --experimental-strip-types --test tests/*.test.mjs` from app on Node 22.17.
The tests use synthetic records and in-memory storage. Use a fresh browser context for manual checks.

- A missing `ndv.version` identifies the legacy layout. Version 1 keeps the original keys
  for saved, folders, collections, recent, requests, dense and compact. Only changed values are written.
  Membership follows saved IDs. If the saved list cannot be read, valid folders can recover those IDs.
- Before repairing a field the app stores its original string under `ndv.recovery.<field>.<number>`.
  Recovery copies stay local and may contain private folder names or history. Keep them private.
  If a backup cannot be saved the original is left in place.
- To recover an individual field, close other gallery tabs and copy the current field and its
  recovery value from the browser's Local Storage inspector to a private file. Review the backup,
  merge valid entries into the current JSON and replace only that field. Restore saved IDs before
  folder membership, then reload. Do not clear the origin or downgrade an unknown version.
- Unknown versions or object envelopes, blocked access, conflicts and quota failures switch the
  session to memory. Use a compatible build or restore storage access and space before reloading.
  Session-only changes do not survive reload. Writes across multiple keys are not transactional.

Downloads uses `view=downloads` and text search (`q`). Catalog filters and sorting are ignored
in this view, even on direct links. Each request counts once, including repeats. The artwork
parameter still opens a preview. Test with Moonveil and `#/favorites?view=downloads&theme=gothic`,
then search for a missing title, reload and go Back.
