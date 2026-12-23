# Moonlight UI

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
