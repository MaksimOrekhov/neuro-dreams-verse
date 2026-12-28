# NDV-021 | Moonlight measurement pilot

Status: draft, no production sign-off. Dashboard queries may be empty until the first consenting visit. PostHog EU project 422295, private dashboards. All times use the project's reporting timezone. Start with the 30-day view.

## Owner shortcuts

| Dashboard | Questions |
| --- | --- |
| [Overview](https://eu.posthog.com/project/422295/dashboard/1255001) | Daily unique browsers, visits, page views, handoffs, returns, most used controls and failures |
| [Artwork performance](https://eu.posthog.com/project/422295/dashboard/1255032) | Which wallpaper attracts interest, saves and JPG or WebP handoffs? |
| [Collections and preferences](https://eu.posthog.com/project/422295/dashboard/1255036) | Compare releases, themes, lighting and filters |
| [User journey](https://eu.posthog.com/project/422295/dashboard/1255037) | Where do people drop out after Preview? Compare manual and automatic deck exposure |
| [Devices and experience](https://eu.posthog.com/project/422295/dashboard/1255042) | Browser families, approximate device class, export presets and diagnostic samples |
| [Traffic and marketing](https://eu.posthog.com/project/422295/dashboard/1255044) | Which source and public campaign brought visits? Which channels produced handoffs? |

Open the overview, compare with the prior period, then drill into the artwork or source. Breakdowns show up to twelve values by default. Change the breakdown limit for a longer list. Do not sum daily unique counts for a monthly audience. Use a unique count across the whole interval. A person using two browsers can count twice. Consent, blockers, storage resets and network failures bias the sample. This is not a census.

For X links append `?utm_source=x&utm_campaign=silver-and-thorn` to a canonical artwork or collection URL, before any hash. Use a **published slug** as campaign. No free text. Campaigns outside the public catalog become 'none'. Sources are first-touch per visit. Known domain or tagged channel, otherwise direct/other. Referrers can disappear in mobile apps. Canonical and share links stay clean. Click **Privacy & analytics → Exclude this browser** on each owner device before testing. No registration is needed for either download format.

## Event contract v1

All names start with `ndv_`. Each event has a fresh UUID. Dimensions are page type, source, campaign, device class and browser family. Artwork context uses a public slug, collection slug, theme, lighting and hair label from the validated catalog. A saved item, folder, account or local database identifier is never a dimension.

| Suffix | Count |
| --- | --- |
| visit | First observed event or 30 minutes idle. Returning means a prior measured visit in this consenting browser. Tabs share best-effort visit state. Simultaneous cold starts can race. |
| page_view, artwork_view, collection_view, preview_view | Initial eligible route and subsequent path changes. Query-only updates and dialogs do not add views. Direct links can skip the grid. |
| artwork_impression | Loaded grid tile or current deck seat at least 50% in viewport for 750 ms while the document is visible. Once per artwork, surface and route view. Deck motion is initial, manual or auto. Geometric exposure cannot prove attention. |
| control_clicked, search_used, filter_changed | Selected named controls, committed nonempty search (once per view), changed filter dimension. No typed values, URLs, arbitrary text or pointer trails. |
| artwork_saved, artwork_removed, collection_saved, collection_removed, folder_used | Individual toggle state changes and completed folder action. Counts of actions, not the current library balance. |
| mode_selected, profile_selected, crop_changed, zoom_changed | Mode, selected preset token (custom sizes stay private), first position/zoom edit per view. A preset does not identify a visitor's actual handset. |
| download_requested, download_handoff, download_cancelled, download_failed | Per attempt, JPG or WebP. Browser handoff follows successful file preparation and save invocation. A closed tab or withdrawn consent can leave an unmatched request. |
| installation_feedback | Optional yes/no answer about the latest handoff via Privacy & analytics. No automatic detection of file retention or installation. |
| link_copied, link_shared, jpg_shared, outbound_x | Successful clipboard call, resolved native shares and outbound X link click. No recipient data or proof of a published post. |
| experience_sample | Where supported, post-consent observations only. Largest paint time, maximum observed interaction duration, cumulative non-input shift until first hide, first sampled deck transition frame rate per view. Missing samples are unknown. These are diagnostics, not definitive Core Web Vitals. |

## Proposed decision rules for owner approval

Review weekly, decide after 30 complete days and at least 200 consenting visits. If below 200, extend once by 30 days and report uncertainty. Compare releases over the same first seven days, with at least 50 exposed browsers per artwork before ranking rates.

- Primary conversion: distinct visit IDs with at least one handoff divided by distinct measured visit IDs in the interval. Target 10% or higher. Below 5% inspect device failures and acquisition mix before expanding the catalog.
- Preview funnel: unique browsers reaching Preview → request → handoff in order within 30 minutes, divided by browsers starting Preview. This is cross-artwork unless filtered to one artwork. Direct downloads do not need Preview.
- Quality: failed attempts divided by requests per format. Investigate above 2% on 100+ attempts or any reproducible blocked download. Report cancellations separately.
- Retention: first-week new browsers returning on days 1–7 after their first visit divided by first-week new browsers with a complete follow-up window. Target 10%. Returning visit share is a different metric.
- Installation indication: yes divided by yes plus no, show both counts and response coverage. No inference about silent visitors.
- Record weekly author minutes from planning through publication manually. Target at most four hours/week. Paid promotion budget $0. Aim for 500 referral visits in 30 days. Review use at 500k events/month and stop before 800k if the remaining free quota is uncertain.

## Privacy and release gate

[PostHog pricing](https://posthog.com/pricing) lists one million free Product Analytics events/month and one year of event retention on free accounts. Confirm the organization plan, shared usage, no paid overage, processor terms, privacy contact and applicable notice/consent requirements before rollout. A 180-day local choice is distinct from server retention. No automatic deletion on withdrawal. Clearing local data resets the browser identifier.

Only the GitHub Pages production origin and path can send to the [EU Capture API](https://posthog.com/docs/api/capture). No third-party SDK, recording, automatic DOM capture, person profiles, credentials, referrer header or offline replay. Network transport still exposes IP and user agent to the provider. Geo enrichment is disabled per event. Honor GPC and DNT. Local choice and random ID expire at 180 days. Browser exclusion persists until changed. Re-check the current choice on every send, including across tabs. A blocked storage API fails closed. Regression fixtures can only POST to a loopback mock. VPS origin needs a separate review including CSP and consent scope.

Before launch:

1. Verify the PR checks, direct URL and refresh for every published page, social image links, 404 fallback, preview, export, original, save and share. Check the consent UI on physical iOS Safari and Android Chrome. Check X card rendering independently.
2. After owner approval, publish with Pages. Use a clean browser. Verify no PostHog traffic before opt-in or after decline, one visit and one request/handoff for a test JPG after acceptance, correct EU project and matching slug. Check WebP, blocked analytics, cross-tab withdrawal and no query text. Exclude the owner browser afterwards.
3. To stop collection, clear projectToken in app/src/analytics/config.ts and redeploy or revert the PR and redeploy the last known good site. Test in a fresh tab. Already loaded copies can continue until reloaded. For urgent containment disable ingestion for the project in PostHog if available. Verify library and downloads remain usable.
4. Record actual deployment SHA, checks, phone results, rollback rehearsal, approved thresholds, budget and go/no-go in #21. No production run or live rollback is implied by isolated tests.

## Verification evidence

On the first PR commit, GitHub Actions passed 177 app tests and 10 additional checks, 170 Chromium, 91 Firefox, 91 WebKit and 49 visual comparisons. The opt-in fixture exercised the download handoff in all three engines with a local collector. Follow-up coverage exercises withdrawal between tabs with an unavailable endpoint and GPC. See the latest [PR checks](https://github.com/MaksimOrekhov/neuro-dreams-verse/pull/107/checks) for current status. Project dashboard creation and configuration were verified in the EU interface. No synthetic visitor traffic was sent to the production project.
