# NeuroDreamsVerse

Mobile-first fantasy wallpaper gallery built with Vue 3, TypeScript, Pinia,
Vue Router and the Moonlight design system.

[Gallery](https://maksimorekhov.github.io/neuro-dreams-verse/) ·
[Moonlight controls](app/README.md#design-rules) ·
[Design tokens](app/src/moonlight/tokens.css)

## Local development

Use Node 22.22.0 and npm. The application lives in `app/`.

```sh
cd app
npm ci
npm run dev
```

Open the local URL printed by Vite. Use `/design-system/` for the legacy UI kit
and `/audit/` for the export audit on that server. Both tools stay local.
Review current controls in the gallery, preview and Saved screens.

For the full Windows verification suite, stop the dev server and run:

```sh
npx playwright install --only-shell chromium firefox webkit
npm run check
```

See [testing](docs/testing.md) for individual commands, other operating systems
and visual review. See [architecture](docs/architecture.md) and
[Moonlight conventions](app/README.md) before changing screens or library data.

## Local backend

See [Docker development](docs/backend/README.md) for a local Vue + NestJS + PostgreSQL stack. The [revisioned catalog API](docs/backend/catalog-api.md) runs locally after verified media sync. The current public gallery remains static. See [Vue API mode, offline behavior and benchmarks](docs/backend/frontend-integration.md) and [Windows quick start](docs/backend/windows-gallery.md).

## Publishing

See [VPS release rehearsal and owner instructions](docs/backend/vps-deployment.md) for NDV-042. Live activation is disabled by default.

Read the [deployment and rollback runbook](docs/deployment.md). The existing
Pages root is retained during migration. The Actions deployment requires an
explicit opt-in and a verified main build. Do not commit generated bundles.
