# GitHub Pages release runbook

## NDV-060 staging and releases

Production is https://ndverse.net/. The public
[Pages preview](https://maksimorekhov.github.io/neuro-dreams-verse/) uses hash
routes, a UTC build stamp, a short source SHA and noindex on every HTML page.
Noindex does not restrict access. Publish public assets only. Analytics eligibility
is limited to the production origin.

1. Bootstrap once by merging the infrastructure PR into main after review.
   Wait for quality and Pages readback to pass. Create develop from that main
   commit. Keep Pages on Actions and its github-pages environment on main.
   No server edits, new secrets or GitHub write token are needed.
2. Open feature PRs against develop. Require Staging checks before merging.
   A successful push to develop triggers Publish staging from the default branch.
   This fast path runs lint, format, types, unit tests and static checks.
   Test the badge SHA, mobile layout, navigation and downloads on Pages.
3. NeuroStudio continues to submit content to main independently. Each main
   release publishes its own marked preview and runs the existing readback.
   After green checks on both tips the staging job merges develop into a
   disposable checkout of main. It never pushes changes to either branch.
   The main preview may be visible briefly during refresh. A conflict or a
   catalog mismatch stops publication. Merge main into develop via a reviewed
   PR to resolve it. The Pages revision.json and ndv-revision identify the
   main catalog for Studio. The ndv-staging tag identifies the feature source.
4. After owner acceptance, open a develop → main PR. Check the exact head,
   refresh acceptance if it changes and use a merge commit to preserve ancestry.
   Leave develop in place. The normal main gates and VPS publisher still apply.
   Approval is the owner's merge decision. This workflow does not change
   branch protections or prevent other authorized writers from pushing to main.
5. For recovery, revert the feature on develop or rerun Publish staging
   manually on main after both push checks pass. To roll back production
   revert the release on main through the usual PR and release gates.

Both publishers use the same Pages deployment lock and check branch tips.
Only the main quality pipeline builds the VPS payload. Staging restores the
existing ndv-public descriptor and archive byte for byte, validating revision,
size, SHA-256 and catalog receipts. The server independently checks main and
its Actions attestation. An unavailable or stale archive blocks staging.
Check Publish staging readback and both version markers before acceptance.
A complete rollout test also needs a develop-only change, an independent
Studio publication and an approved promotion to main.


See [public landing pages](public-pages.md) for generation, canonical URLs,
domain configuration, social cards and static verification.

## State before migration

The public site is [NeuroDreamsVerse](https://maksimorekhov.github.io/neuro-dreams-verse/).
The existing Pages source is the root of main. The checked-in HTML, assets,
artwork, audit and design-system bundles remain in place. The old branch publisher
can still run on a merge independently of this workflow. The new deployment gate
protects the Actions publisher only. Do not copy dist to the root or run the
legacy publish script for new releases.

## Main quality workflow

[Gallery quality and Pages](../.github/workflows/quality.yml) runs for PRs targeting
main and pushes to main. Dispatch [backend.yml](../.github/workflows/backend.yml)
for a manual regression including gallery verification without publication.
[Content release CI](content-release-ci.md) explains the Linux release path,
fallback, Studio checks and recovery. A newer PR run cancels a stale run
for that PR. Pushes to main are serialized. Linux produces one site per run.
In Full mode lint, formatting, node:test and vue-tsc run alongside separate
Chromium, Firefox and WebKit jobs on Linux and screenshot tests on Windows.
Each project verifies the same artifact ID, revision and inventory. The approved
screenshots use a separate fixed catalog. [Retry and rollback](ci-pipeline.md)
describes the gates, retained traces and failure recovery.

In this workflow only a successful main push with the repository variable `NDV_PAGES_ENABLED`
set to the string `true` can package `app/dist` for Pages. A separate job requires verify,
the same variable and a non-PR main ref. Only the deploy job in each publisher receives Pages write and
OIDC permissions. It deploys the workflow's Pages artifact without another checkout
or rebuild. A PR cannot publish, even from a branch named main in a fork.
No workflow writes generated files or commits back to the repository.

## Cutover after owner approval

1. Record the last working Pages run and commit. Preserve the current branch
   publication and a known-good source revision. Verify that the production
   root, a direct hash link, the UI kit and audit are reachable. Confirm the
   repository variable is absent or false.
2. Merge only the reviewed PR after checks pass. Confirm the workflow on main
   also passes with the new release job skipped. Keep the existing root files.
3. Under Settings → Environments restrict `github-pages` deployments to main.
   Under Settings → Pages → Build and deployment change Source to GitHub Actions.
   See [GitHub's source guide](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
   and [custom workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
4. Set `NDV_PAGES_ENABLED=true` under Settings → Secrets and variables → Actions →
   Variables. On the next approved main push check verify, deploy, readback,
   the environment URL and commit SHA. Passing pushes to main publish automatically.
5. Check the [gallery](https://maksimorekhov.github.io/neuro-dreams-verse/),
   [direct preview](https://maksimorekhov.github.io/neuro-dreams-verse/#/wallpapers?art=moonveil),
   [collection](https://maksimorekhov.github.io/neuro-dreams-verse/#/collections/gothic),
   [design system](https://maksimorekhov.github.io/neuro-dreams-verse/design-system/)
   and [audit](https://maksimorekhov.github.io/neuro-dreams-verse/audit/) with a cold
   cache and a previously open tab. Confirm scripts, CSS, fonts, WebP files and
   lazy route chunks return successfully below the project path. Verify all audit
   rows, original and cropped downloads. Record the run URL, SHA, deployment URL,
   time and smoke results in the release log.
6. Only after a successful cutover and a rollback drill, use a separate reviewed
   cleanup PR to remove the obsolete generated root files and old copy script.
   Keep the source, app/public, tests and intentional screenshot baselines.
   Vite emits to ignored app/dist. Never add dist to Git.

## Cache handling and rollback

Each artifact replaces the site. Vite chunks are content-hashed. An old open tab
can still request an expired chunk on its first lazy navigation. A hard refresh
loads the current HTML. Check both cached and fresh sessions before diagnosing
a missing asset as a build failure. Git history of old bundles does not keep them
available to browsers under Actions hosting.

- **Failed check before deployment.** Leave the previous site in place. Inspect
  the first failing step and retained evidence. Fix the source and verify again.
- **Failed migration.** Disable the variable and cancel any pending publication.
  While the legacy root still exists, restore Deploy from a branch → main →
  /(root) in Pages settings and verify the legacy build. Never point branch
  publication at a source-only root after cleanup.
- **Bad deployed release.** Disable the variable, stop pending deployments and
  prepare a revert PR restoring the last known-good source and lockfile. Run
  checks, enable the variable before the approved merge and verify the resulting
  main push. Re-run the smoke checks and record both SHAs. This path remains available
  after the seven-day artifact retention window. Do not force-push main.

## Evidence

[PR #25 run 51399245670](https://github.com/MaksimOrekhov/neuro-dreams-verse/actions/runs/51399245670)
failed the formatting gate on a Windows checkout. Package and deploy did not run.
The main deployment and live rollback drill are pending approval. A passing PR
is not evidence of a successful production deployment.
