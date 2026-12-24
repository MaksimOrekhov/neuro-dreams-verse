# HD verification and physical phone checklist

## Local evidence

Measurements from the initial NDV-018 implementation (62bf8bf), before the review fixes. Windows, production Vite preview under /neuro-dreams-verse/, Playwright Chromium, 390 × 844 CSS pixels, DPR 2, reduced motion, loopback without throttling. Median of three fresh browser launches per scenario. Run `npm run build`, then `npm run measure` or `npm run measure -- --hd` in app. For the baseline use the same measurement script with a build from 73bd748. The sample starts at /audit/?sample with automatic batch auditing disabled. It has no baseline equivalent.

| Metric | Home → Moonveil before | Home → Moonveil after | Audit → Holly Archer |
|---|---:|---:|---:|
| Cold network requests | 18 | 19 | 7 |
| Transfer bytes | 1,433,314 | 868,657 | 131,466 |
| Last cold response (ms) | 84 | 86 | 31 |
| Browser private memory after load (MiB) | 99.9 | 98.6 | 81.0 |
| Open to enabled JPG (ms) | 52 | 59 | 57 |
| Browser private memory in Preview (MiB) | 105.8 | 106.5 | 92.3 |
| Click to completed JPG (ms) | 119 | 145 | 312 |
| Browser private memory after JPG (MiB) | 108.0 | 110.0 | 97.4 |

Cold measurements count navigation and resource timing entries with positive transferSize up to network idle. Memory is the sum of Windows private bytes of Chromium processes sampled at three points. It includes browser overhead and misses transient peaks. Timings include Playwright interaction and download handling. The original implementation fetched the full files on Home and encoded the preview canvas synchronously. Separate thumbs and previews cost one additional request here but cut cold bytes by 39.4%. Full-source fetching now contributes to JPG latency. These short local runs do not establish device performance improvements.

## Composition and safety

Open /audit/ to decode 27 WebPs and check 72 JPEGs across all ratios at 1× and 2.25× with an offset. Each variant is fetched independently. Each result is checked against the clean original crop and preview projection on a 90 × 180 RGB comparison grid. Limits for mean absolute channel error on a 0–255 scale are 5 against the original and 12 against preview. Each 10 × 10 tile must also stay within five times the corresponding limit. In local Chromium the worst means were 1.44 and 6.08 respectively. Holly Archer scored 0.95 and 2.12. A separate three-engine test compares the actual default download against the source at full resolution with Lock enabled. Synthetic touch tests cover pinch and drag. Web Share is mocked.

The four source PNGs supplied for this task are 1440 × 2176. Holly Archer uses scene-03. The 1× crops are 1004 × 2176 (9:19.5), 979 × 2176 (9:20), 1224 × 2176 (9:16) and 1088 × 2176 (9:18). The 1080-wide default remains open. Review of the four Lock ratios for Moonveil and Holly Archer found the old clock overlapping the eyes at 9:16. The revised clock is above the eyes in these samples. Reviewed 37 updated visual baselines for resized artwork, focal placement, clock and download labels. No comparison thresholds changed.

Preparation accepts up to 48 MP, automatically reducing Download when needed. Production builds verify every standard ratio at 1×. The app declines JPEG source decodes above 16 MP and output canvases above 12 MP or 8192 pixels on either edge. A 12 MP RGBA surface alone uses about 46 MiB, plus decoded images, encoder and browser overhead. Devices may run out of memory earlier. Save the original when fitting is unavailable. Native sharing requires browser support, a secure context and user activation. After slow preparation or a first NotAllowedError, use Share now to share the same file with fresh activation. Unsupported files can still use Download JPG. Native dismissal is silent. Preview and Original errors are independent. Retry the failed action and check that failed requests never enter Downloads.

## Physical phones — partial verification

On 2026-12-24 the author reported that the entire smartphone checklist passed without observed defects on the deployed c623893 build. This included saving and opening the original and cropped files, setting wallpapers, sharing and navigation. Model, OS and browser are unknown. Neither platform is individually signed off yet. See [NDV-018](https://github.com/MaksimOrekhov/neuro-dreams-verse/issues/18).

Use the reviewed build over HTTPS on each device. Open /audit/?sample and tap Try Holly Archer. Record results independently. A simulator or automated browser is insufficient.

| Device | Model | OS version | Browser/version | Date / build | Result |
|---|---|---|---|---|---|
| iPhone | pending | pending | Safari | pending | unconfirmed |
| Android phone | pending | pending | Chrome | pending | unconfirmed |

Repeat this checklist for each row.

- [ ] Save Original WebP. Find the file in Files or Downloads, verify 1440 × 2176 and open it in Photos or Gallery. Record any WebP import limitation.
- [ ] Save the default JPG and check 1004 × 2176. Drag, pinch, change ratios, reset and save another crop. Compare the selected composition with the opened file.
- [ ] Check sharpness, skin tones, highlights, edges and alignment of eyes. Confirm no simulated clock, icons or controls in either file.
- [ ] Set the crop as the lock screen. Record any OS zoom or movement and check the real clock against the face.
- [ ] Set the crop as the home screen and check icon placement, scrolling, system blur and zoom.
- [ ] On a slow connection test Share now if offered. Change the crop and verify that the old file cannot be shared.
- [ ] Share a cropped JPG to a local destination via Native Share, verify the received file and test dismissal. Verify link copying.
- [ ] Repeat several openings, exports and cancellations. Record browser reloads, missing files, unresponsive controls, unexpected history entries and any differences from Preview.
