# QA report: premium release

QA date: 2026-12-22. Headless Chromium and WebKit on Linux. No iPhone was used. QA did not modify application source.

Tested code: commit `8f63fc5` (equal to `origin/main`). At the time of writing GitHub Pages serves `my-promises-v12` and its `app.js` matches that commit byte for byte.

## Verdict
No High bug remains. It is reasonable to try on the phones. One Medium layout problem and four Low bugs are open, and the CPU x4 performance budget is not met. The new Worker features (reminders) were not checked against the live relay.

## Test suite
* Full `npm test` run during the fixes: **unit passed; E2E 478 passed, 8 skipped, 6 failed** (22.7 min). `app.js` was edited and the release committed while it ran, so this run did not test one fixed tree.
* The 6 failures (stage layout at 390x664, long-press menu expecting Share on a draft, one WebKit push flow) were re-run on `8f63fc5`: **16 of 16 passed** (those tests, all four projects).
* `regressions`, `flows`, `envelope` and `offline` specs on `8f63fc5`: **136 passed, 4 skipped, 0 failed**. Unit tests: **29 passed, 0 failed**.
* The whole suite has **not** been run in one pass on `8f63fc5`.

## First-pass bugs, re-checked

| Bug | Result |
|---|---|
| B1 envelope viewer covered its buttons | Fixed. Every stage button is reachable (Chromium and WebKit; 375x667, 375x548, 390x844, 390x664; short, medium, 280 characters; own and received). The stage now scrolls; see O1 |
| B2 shared draft flipped the partner's identity | Fixed for paired phones and for the Share menu; see O4 |
| B3 toasts cut off | Fixed |
| B4 false "opened your promise" | Fixed |
| B5 dead app after deploy | Fixed. The first version of the fix broke offline use completely; fixed again and re-checked with a real service worker. See O3 |
| B6 Undo replaced by another toast | Fixed |
| B7 tear-up dialog text | Fixed |
| B8 damaged backup | Partly fixed: the app boots; see O2 |
| B9 Worker 503 on `prefs: null` | Fixed |

## Open bugs, by severity

### O1. Medium: after sealing a long promise on a small phone, "Send" is off screen
`app.js` `fitEnv` (reserves height for the raised letter while the envelope is still closed), `index.html` `.estage`.
At 375x667, write a 280-character promise and seal it. The screen shows the title, a large empty area and the envelope. "Send to Jan" is 78 px below the bottom edge and "Done" 132 px, with no hint to scroll. At 375x548 it is 197 px. At 390x844 it is fine. Opening such a promise from the list looks the same. Scrolling works. Screenshot `10c-ceremony-long-375x667` (taken just before the last `fitEnv` change).

### O2. Low: Memories does not open with a non-numeric `keptAt`
`app.js` `migrate` cleans `created` and `sealedAt` but not `keptAt`; `js/features.js:556-582` then throws "Invalid time value". Restore a backup with `{"kept":true,"keptAt":"x"}` and tap Memories. Needs a damaged or hand-edited file.

### O3. Low: offline reload between the first open after this update and "Refresh" shows a dead page
The old v11 worker answers `app.js?v=12` from its cache with the old `app.js` (`ignoreSearch`). Reproduced in Chromium. Closing and reopening the app, or tapping Refresh (even offline), recovers. It can only happen once, during the v11 to v12 update.

### O4. Low: your own link on an unpaired phone can still switch sides
`app.js` `receive`. Not paired, open your own letter link, tap "Add my seal": this phone becomes the partner. The app cannot tell this apart from a partner phone that never chose a side. Fix in Settings.

### O5. Low: swiping down on the title of a scrolled stage closes it
`js/motion.js` `swipeDown` treats `.stitle` as a drag handle even when the stage is scrolled. Swiping down elsewhere scrolls back correctly.

### Design limits (not counted as bugs)
* A reaction or "opened" receipt is recorded only if the app is open when it arrives, or the notification is tapped.
* The Worker rate limit is per isolate. Anyone holding the app key can create many couple records and use up the free KV write quota.
* Reminders need the new Worker, a KV namespace and the cron trigger. The live relay is still the old Worker: `GET /health` returns `{"ok":true,"configured":true}` with no `reminders` field.

## Requirements (from REQUEST.md)
"Suite" means the builders' specs passed and QA did not test it separately. "Code" means read in the source only.

| Requirement | Result | How checked |
|---|---|---|
| 1 debug overlay, PERF.md, Linux inspector steps | PASS | screenshot, read |
| 1-2 no frame over 16 ms, no long task over 50 ms | **FAIL** at CPU x4; at x1 one ceremony frame of 33 ms | measurements below |
| 2 only transform and opacity animated | PASS for stamping and ceremony | suite |
| 3 canvas balloons, DPR cap, fixed step, pause, low-power | PASS | code, suite |
| 4 art in a worker, cache, pre-warm | PASS | 12 of 12 marks identical to the old release; code |
| 5 envelope animation, thumbnails | PASS headless; Safari flap flicker not verifiable | screenshots, suite |
| 6 drag sheets, swipe down, springs | PASS with O5 | synthetic touch, suite; feel not verifiable |
| 7 self-hosted fonts, preload, launch images, splash | PASS | code, offline run, screenshots |
| 8 audio warm-up and pre-render, iOS silent switch | PASS (code, suite) | nothing was listened to |
| App-like page, 16 px inputs, nothing wider than screen | PASS | CSS, screenshot runs |
| Press feedback, timing tokens 120/200/320 | PASS | code |
| Undo 5 s, delete synced only after | PASS | own check, suite |
| Long-press menu, autosave, counter | PASS | own check, suite |
| Onboarding, three cards, first launch only | PASS | screenshots, suite |
| Friendly errors, retry queue | PASS | toasts checked, suite |
| Update prompt | PASS | real service worker in Chromium |
| VoiceOver labels, focus order | NOT VERIFIED | code has dialog roles and focus handling. "Restore" wraps a hidden file input and is probably not focusable |
| Reduced motion | PASS | suite |
| Contrast AA | PASS for the main text colours (5.2:1 or better, computed on solid backgrounds) | gradients and pulsing hints not measured |
| Dynamic Type | NOT VERIFIABLE | code scales by `--ts` |
| Keyboard keeps the textarea visible | NOT VERIFIABLE | code uses `visualViewport` |
| Postcard | PASS in WebKit; iOS share sheet not verifiable | rendered image viewed |
| PDF promise book | PASS (suite) | PDF not opened in a viewer |
| Daily and anniversary reminders | NOT VERIFIABLE live | unit tests, local probes |
| Kept note and photo, gold stamp | PASS | screenshots, suite |
| Memories | PASS with O2 | screenshots |
| Reactions | PASS headless | suite, screenshots |
| Photo ASCII splash | PASS (suite) | |
| Wax colours, monogram | PASS | screenshots, suite |
| Delivery receipts | PASS | own check, suite |
| Re-subscribe, `gone`, pairing, re-pair, unpair | PASS | old and new app both directions, suite |
| APP_KEY list, rotation doc, rate limit | PASS | probes, read |
| Backup and restore across versions | PASS with O2 | own checks, suite |
| Worker auth, origin, endpoint allow-list | PASS | bad key 401, bad origin 403, hostile endpoints refused |
| XSS via link or backup | PASS for the payloads tried | nothing executed |
| Share links old and new app | PASS | both directions, both engines |
| sw.js bumped, pushed, live | PASS | v12; see top |
| `npm test` green | **Not shown** in one run | see Test suite |

## Service worker upgrade (Chromium, real worker)
v12 waits, the update bar appears, Refresh activates it and removes the v11 cache. Offline after the update works with data, also with the HTTP cache cleared. A simulated v13 waits, prompts and activates. Exception: O3.

## Performance
`tests/perf/measure.js`, Chromium, one run each. "frame" is the worst frame, "task" the longest long task, in ms. "First pass" was measured before the bug fixes, "now" on `8f63fc5`.

| Case | PERF.md before → after | QA first pass, old → new | QA now |
|---|---|---|---|
| x1 ceremony frame | 50 → 16.8 | 50.1 → 16.8 | 33.3 (1 dropped) |
| x1 sheet open frame | 16.8 → 16.8 | 16.8 → 33.3 | 16.8 |
| x4 ceremony task | 180 → 89 | 186 → 96 | 92 |
| x4 ceremony fps | 54.6 → 53 | 54.6 → 52.8 | 52.4 |
| x4 sheet open task | 64 → 0 | 64 → 54, repeat 0 → 53 | 57 |
| x4 sheet open frame | 66.6 → 66.6 | 66.7 → 50.1 (repeat) | 49.9 |
| x4 list scroll fps | 55 → 51.7 | 55 → 54.5 | 53.5 |
| x4 splash frame | 16.8 → 33.3 | 16.8 → 16.8 | 33.4 |

PERF.md's "sheet open task 0 at x4" did **not** reproduce: QA measured 53 to 57 ms, over the 50 ms limit. The WebKit table was not re-measured.

## Screenshots (`qa/screenshots/`, WebKit)
`-375` is 375x667, `-390` is 390x844. Envelope, toast and dialog shots were retaken on `8f63fc5`.

| Files | Finding |
|---|---|
| 01 splash, 02 onboarding | OK (the 390 splash was caught during fade-out) |
| 03, 04 home | OK. A long "today's reminder" fills the screen; balloons pass behind text |
| 05 long-press menu | OK |
| 06-09 editor and ceremony | OK for short text |
| 10c ceremony, long text | O1 |
| 10, 11, 11b, 11c envelope | Nothing covered. On 375x667 the buttons need scrolling and the back button scrolls away with the page |
| 12 postcard, 13 kept sheet | OK |
| 14 tear-up, 15 undo | OK |
| 16 memories | OK; very long words are cut with an ellipsis |
| 17 settings | OK; "Enable notifications" wraps and stays after enabling |
| 18 update, 19 offline banner, 20-21 received | OK |
| 22 debug overlay | Covers the sound button while `?debug=1` (taps pass through) |
| 23 long toast | OK |

## Cannot be verified without a real iPhone
Apple push delivery and notification taps with the app closed; Home Screen install, launch images and the real v11 to v12 update on iOS; share sheet for links, postcard and PDF; 3D flap flicker; real frame rates, touch feel, keyboard and safe areas; sound with the silent switch; VoiceOver and Dynamic Type; Cloudflare KV and cron.

## Real-iPhone checklist
Both phones need iOS 16.4 or newer. **A** is yours, **B** is your partner's.

### Update (each phone)
1. Open **My promises** from the Home Screen, wait 10 seconds, close it in the app switcher, open it again. Do this twice.
2. Check all promises are there. Then: gear icon, **Save backup**, save to iCloud Drive.

### Feel (phone A)
3. Reopen the app: no white flash. Tap the splash to skip it.
4. Balloons drift smoothly. Tap one with the silent switch on: pop and sound.
5. Settings: drag the sheet down a little (springs back), flick it down (closes).
6. Write a promise: the keyboard does not hide the text.
7. Ink, press, stamp: the print appears at once and the thud matches the stamp.
8. Seal and open the envelope: no flicker on the flap. Swipe down to close.
9. Write a very long promise, seal it, scroll to find **Send** (see O1).
10. Press and hold a promise. Tear one up, then tap **Undo**.
11. Type a promise, kill the app, reopen, tap **Write a promise**: the text is back.

### New features (phone A)
12. Sealed promise, **Save postcard**, Save Image, look in Photos.
13. Settings, **Download all as a PDF promise book**, save to Files, open it.
14. Mark a promise kept, add a note and photo. Open **Memories**.
15. Change the wax colour and seal letters. Choose a photo for the splash.
16. Airplane Mode on, close and reopen the app: it looks the same. Airplane Mode off.

### Two phones
17. A: check the relay key, **Enable notifications**, **Pair with partner**, send the link to B.
18. B: paste it under "Paste a pairing link", **Pair**, **Enable notifications**. A gets "Paired"; tap it.
19. A: write, seal, **Send**. B gets a push, opens it, adds the seal.
20. A gets "Sealed forever", and "opened your promise" once B opens the envelope.
21. B: tap heart, hug or kiss. A gets a push and sees it float.
22. A: Airplane Mode on, seal and send ("Saved to send"). Airplane Mode off, open the app: B gets it.

### Reminders (after the new Worker is deployed, see worker/README.md)
23. Both: turn on the daily reminder, 10 minutes ahead (IST). Lock the phones; both get it within 5 minutes of that time.
24. **Unpair** (tap twice), pair again: no duplicate notifications.
