# Testing NeuroDreamsVerse

Run commands in `app/`. Use Node 22.22.0 (the CI version) and npm. Stop local Vite
servers before a clean install on Windows because they can hold esbuild.exe open.

```sh
npm ci
npx playwright install --only-shell chromium firefox webkit
npm run check
```

Playwright starts and stops its own Vite production preview on
`http://127.0.0.1:4186/neuro-dreams-verse/`. Leave that port free. Each test
gets a new context without saved credentials. A two-page test shares only its
own context. Never use a personal browser profile for these tests.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | Flat ESLint configuration for JS, TypeScript and Vue with no warnings allowed |
| `npm run lint:fix` | Apply safe lint fixes, including Vue attribute order |
| `npm run format` | Write Prettier output. Review the diff before committing |
| `npm run format:check` | Check formatting without modifying files |
| `npm run typecheck` | Check the gallery, design system, audit, Playwright and Vite configuration with vue-tsc |
| `npm test` | Run node:test with TypeScript stripping. Includes Pinia, memory routing, SSR and image metadata checks |
| `npm run build` | Typecheck then build all three Vite entries into dist |
| `npm run test:e2e` | Check the existing dist. Rebuild first after changing application source |
| `npm run check` | Run lint, format check, unit tests, typed build and all Playwright projects in sequence |

The existing node:test suite already imports the small domain modules directly,
uses Vite for SFC rendering and exercises Vue Router and Pinia. Vitest would add
another runner and migration work without removing a current test limitation.

ESLint and Prettier exclude dependencies, public files, build output, screenshots
and browser reports. Use two spaces, single quotes and no trailing semicolons.
Put multi-statement Vue handlers in script setup to keep formatting and template
parsing consistent. Keep UI copy in English.

## Browser coverage

- Chromium covers navigation, search and sorting, sidebar state, reload, keyboard
  and focus, reduced motion, exports, real decoded dimensions, failed images,
  history, folders, bulk edits, Undo, corrupt storage and denied storage access.
- Firefox and WebKit repeat the six `@critical` cases. Run them with
  `npm run test:e2e -- --project=firefox --project=webkit`. These engines do not
  substitute for testing OS-level wallpaper installation on a physical phone.
- Run `npm run test:e2e -- accessibility.spec.ts` for axe. The scans include
  mobile and desktop pages, Preview, mobile filters, multi-select, folder creation
  and the Moonlight demo. No rules are disabled. Automated checks cannot assess
  every keyboard sequence or the usefulness of spoken descriptions.
- `npm run test:e2e -- motion.spec.ts` enables animation. Browser frames track
  the hero controls and title opacity and check for stale or overlapping cards
  during repeated Saved/Recent switches. This covers motion between static frames.
- For stale Undo, seed a synthetic folder with ID 0, unfile it or delete the folder
  in A, then remove and re-save ID 0 in B. Undo in A must leave a single favorite
  and no membership. Pinia tests also delay events and mix changed and untouched
  members in the same operation.

## Visual review

The canonical environment is Windows x64, the locked Playwright Chromium headless
shell, device scale 1, dark mode, en-US and UTC. CI uses windows-2025. All 49
viewport baselines live in `app/e2e/snapshots/win32/`. Other platforms render
fonts differently. Use Windows for the canonical visual gate. On another OS use
`npm run test:e2e -- --project=chromium --project=firefox --project=webkit` for
the nonvisual suite. Do not copy baselines between operating systems.

The seven views are Home, Wallpapers, Collections, Gothic, Favorites, Preview
and the design system. Widths are 320, 390, 768, 959, 960, 1366 and 1440 CSS px.
The fixtures use known IDs and folder names. Motion is reduced, animations are
disabled at capture, the caret is hidden and fonts and images are decoded before
comparison. Preview must enable export. Playwright waits for a stable capture.
A per-pixel threshold of 0.12 tolerates minor rasterization noise. At most 0.05%
of the viewport may differ (about 91 pixels at 320 × 568). A shifted button or
missing label should exceed this limit. Inspect the diff before changing any limit.

Ordinary runs use `updateSnapshots: 'none'`. A missing baseline fails the run.
For an approved visual change only, rebuild, inspect expected/actual/diff images,
then update just the relevant case locally. For example:

```sh
npm run test:e2e -- --project=visual -g "gothic at 390" --update-snapshots=changed
npm run test:e2e -- --project=visual
git diff --stat -- e2e/snapshots
```

Use `--update-snapshots=missing` only when intentionally adding a new reference.
Review every changed image separately. Never let a failing CI job accept its own output.

## Triage

Open `npx playwright show-report` locally. For CI, download the Playwright artifact
from the failing run within seven days. Extract it and point `npx playwright
show-report` at the extracted playwright-report folder. Open a retained trace
with `npx playwright show-trace path/to/trace.zip`. Screenshots and traces can
include test storage and network traffic. Keep fixtures synthetic.
