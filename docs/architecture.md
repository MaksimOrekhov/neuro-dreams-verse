# NeuroDreamsVerse architecture

The gallery is a Vue 3 client application. Source paths below are relative to `app/src/`.
The Vite entries for the gallery, Moonlight review and export audit remain separate.
Only the gallery installs Vue Router and Pinia. The review and audit use isolated demo state.

The [local API provider](backend/frontend-integration.md) resolves a complete snapshot before initializing the guest library and hash router. Unavailable references stay in storage. Unknown collection slugs remain in the URL while degraded.

## Where a change belongs

| Module | Responsibility |
| --- | --- |
| `main.ts`, `App.vue` | Resolve the catalog, initialize Pinia and wait for the initial route. Keep navigation, search focus, notification and preview hosts mounted across page transitions. |
| `router.ts`, `navigation.ts` | Route records, hash history, query decoding and navigation commands. |
| `pages/Home.vue` | Featured and editorial galleries. Search results reuse Wallpapers. |
| `pages/Wallpapers.vue` | Catalog heading, filters and results. |
| `pages/Collections.vue`, `pages/CollectionDetails.vue` | Collection discovery, cover, bookmark, scoped grid and related art. |
| `pages/Favorites.vue` | Library views, selection, pinned collections, request rows and empty states. |
| `composables/gallery.ts` | Provide one set of computed results per shell. Join URL criteria, catalog and library without copying them into a second store. |
| `composables/viewer.ts`, `composables/position.ts` | Freeze the current library order while previewing, record visits, remember scroll and restore focus. |
| `components/`, `ui/`, `theme.css` | Feature components, shared gallery heading and grid, Moonlight controls and tokens. Canvas, pointer state, zoom and screen overlays stay in the viewer. |
| `stores/library.ts` | One Pinia setup store for the local library, preferences, notification payload and the current Undo action. |
| `storage.ts`, `libraryActions.ts`, `library.ts` | Validated persistence, operation-specific inverses and pure helpers for memberships, selection and history. |
| `snapshot.ts`, `apiCatalog.ts`, `catalogCache.ts` | Prepare, validate and atomically publish a complete gallery. Persist only public API data in IndexedDB. |
| `catalog.ts`, `collections.ts`, `filters.ts` | Read the [versioned manifest](catalog.md), resolve release membership, sort and filter works and encode query parameters. |

## Routes and browser history

Hash history uses the current document path. The same build can run at `/` or
`/neuro-dreams-verse/` without a server fallback for each section. Home accepts
`#/` and `#/home`. The catalog, collections, detail and Favorites pages load on demand.

- `#/wallpapers?theme=gothic&palette=red&q=rose&art=crimson-rose` opens a preview over filtered results.
- `#/collections/gothic` locks the grid to the original Gothic release. The Gothic theme filter spans all Gothic releases. Unknown collection slugs return to the collection list.
- `#/favorites?view=recent`, `view=downloads` and `view=<folder-id>` select local scopes. A missing folder falls back to Saved. Downloads counts request events, including repeats, and supports text search only.
- Search pushes the first nonempty query and replaces further edits. Scope changes reset filters and search. Theme, palette, light, hair and sort share the existing filter codecs.
- Opening a preview pushes one entry. Cycling replaces its artwork. Close uses Back, so Forward returns to the last viewed work. A direct preview gets a parent entry without the art parameter. The modal history flag prevents another parent on refresh.
- Vue Router restores saved scroll positions. The shell supplements the browser entry with vertical position and focus information, preserving router state. Scroll runs after rendering and ignores superseded navigation. If the opener disappeared, closing a preview tries the artwork card, then the main heading.

The URL owns route state. A page reads `useGallery()` and invokes navigation commands. Keep transient UI state such as search visibility, selected rows, an unapplied filter draft and gestures local.

## Library and storage boundary

`useLibraryStore()` owns a single instance of `useLibraryStorage()` per Pinia.
The store exposes its reactive fields directly and registers one cross-tab listener.
The listener is removed on store disposal. Tests use `defineLibraryStore(access)`
with two Pinia roots and shared synthetic storage. No persistence plugin or second
watcher serializes the same data.

The version 1 layout keeps `ndv.saved`, `ndv.folders`, `ndv.collections`,
`ndv.recent`, `ndv.requests`, `ndv.dense` and `ndv.compact`. Missing
versions migrate in place. Validation retains valid IDs including zero, ordering,
folder links and duplicate request events. Damaged fields are backed up before
repair. Unknown versions and access, conflict or quota failures switch to temporary
state. See [recovery instructions](../app/README.md#library-storage-and-recovery-ndv-014).
Recent views keep eight unique works. Requests keep the last 100 events.

### Undo and newer changes in another tab

Comparing final IDs cannot distinguish a save from a later removal followed by a
new save. Each favorite or folder operation writes a fresh token for just the
identities it changes. `ndv.undo.v1` holds pairs of identity and token. It contains
no folder names or history records. The actual rollback function lives only in
the originating Pinia instance.

1. A saves ID 0. B removes and re-saves it, replacing its token twice.
2. Before Undo, A reloads validated data and tokens even if no storage event has arrived.
3. A skips ID 0 because its original token no longer matches. Changes to other IDs
   leave their own independent Undo eligibility intact.
4. A folder has a token for its lifecycle and contents. Each folder/work pair has
   its own token for filing and unfiling. Undo of unfiling and deletion also checks that the original save token still matches, including absent tokens for untouched legacy saves. Undo of a batch reverses only eligible
   members. Undo of creation leaves a subsequently edited folder in place.
5. Clearing history has a separate inverse. Newer views and requests stay in
   front of the restored entries, subject to the existing limits.

The token list retains the latest 512 identities or the whole latest batch if
larger. Missing tokens invalidate that part of Undo. Invalid JSON is quarantined.
Older clients that do not write tokens cannot signal every repeated edit.
The mechanism handles sequential edits and delayed events. localStorage does
not provide a transaction across tabs or keys. Truly simultaneous writes can
still conflict. In memory mode edits and Undo remain local to the tab.

## Extending and verifying

- Add a page in `pages/` with a route record. Keep existing hash destinations and test deep links and reloads. Derive new filters through the query codecs.
- Add persistent fields only through the storage validator, migration tests and store. Keep schema changes backward compatible or explicitly version them. Include the inverse and affected identities when adding an undoable operation.
- Keep catalog changes behind data and selection helpers. Preserve stable work IDs and existing links when replacing demo data. Reuse Moonlight tokens and controls across pages.
- Run `npm test` and `npm run build` from `app`. The rendered Downloads test installs the production routes with memory history. Routing and Pinia tests exercise navigation and independent tabs without touching a user profile.
- For browser checks use a fresh context. Check filters, scroll, direct preview, switching art, Back/Forward, rapid navigation, focus and a second tab. Run `npm run preview -- --base /neuro-dreams-verse/` to exercise the Pages subpath locally.

## Preview and export

- Home mounts the active carousel image and its two neighbors. Catalog cards lazy-load thumbs. The fitting dialog chooses a thumb only when it covers the current crop at display density. Otherwise it uses the preview. It warms one next preview at low priority.
- `fit.ts` defines a bounded rectangle in original pixels and uses portrait focal coordinates on reset. Each axis is normalized against the original before projection into a derivative. This preserves composition across rounded dimensions. The clock uses a percentage of the device height. ScreenOverlay is a sibling of the canvas.
- A ResizeObserver keeps the interactive canvas within the CSS box at up to 2× density and 1680 pixels on its longest side. The preview component releases the observer, adjacent image and backing store on unmount.
- `export.ts` fetches Download only on an explicit Original WebP, JPEG export or share request. It checks bytes, WebP signature and decoded size. A temporary canvas draws only the original crop and encodes a JPEG Blob at quality 0.96. No base64 copy is needed. The download link gets a short-lived object URL. Sharing receives a File.
- One controller owns each operation. Changing the crop or work, closing Preview or choosing Cancel aborts loading, releases the canvas and invalidates outstanding callbacks. Browser encoders may still finish internally. Only a current download dispatch records a request. Preview failure disables cropping and sharing until Retry succeeds. The independent Original action in Preview and the card uses `composables/original.ts` to validate the WebP before dispatch. A failed Original action can be retried without reloading Preview. The browser does not confirm saving to Photos.
- Native Share checks canShare with the prepared JPEG File. If activation expired or the first attempt returned NotAllowedError, Share now calls share synchronously on the next tap. Dismissing the native sheet is silent. Download JPG can reuse the prepared file if sharing is unavailable. Changing image, zoom, position or ratio, resetting or closing invalidates that file.
- `mediaLimits.ts` shares limits and aspect ratios between the preparation script, catalog validator, Audit and browser exporter. Masters up to 48 MP are reduced when necessary to fit 16 MP for Download and 12 MP with at most 8192 px per JPEG side for each 1× crop. See [preparation](catalog.md#preparing-a-release).
- The [audit page](hd-verification.md) independently loads every variant for diagnostics. Use /audit/?sample to test the portrait without automatic downloads. The audit fixture does not enter the gallery, storage or editorial ordering.
