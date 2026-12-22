# My promises: architecture

Plain HTML/CSS/JS served as-is by GitHub Pages. No build step. Offline via `sw.js`.

## Modules

Classic scripts, loaded with `defer` in this order. Each new module injects its own CSS and DOM and talks to the app through `window.MP`.

| File | Role |
|---|---|
| `index.html` | Markup, critical CSS, self-hosted `@font-face`, iOS launch images, splash shell |
| `js/splash.js` | `window.Splash`: canvas ASCII heart, or an animated reveal of your photo (`localStorage.mpSplashArt`) |
| `sound.js` | `window.SFX`: effects pre-rendered to AudioBuffers; every call takes an optional delay |
| `js/motion.js` | `window.Motion`: timing tokens (120/200/320 ms), springs, drag-to-dismiss sheets, stage swipe-down |
| `js/store.js` | `window.Store`: IndexedDB key/value (art cache, kept photos) |
| `js/art.js`, `js/art-worker.js` | `window.Art`: thumbprints and seals, generated in a Web Worker, cached by seed |
| `envelope.js` | `window.Envelope`: bitmap envelope, wax colours, "kept" stamp, `thumb`, `sealBitmap` |
| `js/fx.js` | `window.Fx`: balloons, dust and bursts on two canvases |
| `app.js` | Core app and `window.MP`: data model, overlays, editor, stage, links, backup |
| `js/mailbox.js` | `window.Mailbox`: keeps both phones' books the same through the Worker's encrypted mailbox |
| `js/invite.js` | `window.Invite`: the invitation's code and the short code typed in Settings |
| `js/sync.js` | `window.Sync`: push, pairing, retry queue, receipts, reactions |
| `js/ux.js` | Onboarding, long-press menu, service worker registration and update prompt, offline banner |
| `js/features.js` | Postcard, PDF book, kept moments, memories timeline, wax/monogram, photo splash settings |
| `js/debug.js` | FPS / long-task overlay, only with `?debug=1` |
| `sw.js` | Versioned precache (cache-first), push, notification clicks |
| `worker/worker.js` | Cloudflare Worker: Web Push relay and the shared mailbox (D1, `worker/schema.sql`) |

### `window.MP`

State (`state`, `save`, `render`, `migrate`, `restore`), UI (`toast`, `openOverlay`, `closeOverlay`, `makeSheet`), actions (`openEditor`, `viewSealed`, `askTearUp`, `tearUp`, `shareLetter`, `linkFor`), `addLinkHandler(name, fn)` for `#name=<base64url JSON>` links, and events via `on`: `ready`, `render`, `settings`, `save-settings`, `view`, `received`, `sealed`, `kept`, `deleted`, `backup`, `restored`, `saved` (after every `save()`).

## Overlay manager (`app.js`)

One stack holds every overlay (sheets and the stage). The last one opened is on top.

* `openOverlay(el)` / `closeOverlay(el)` / `closeTop()` / `closeAll()`; opening an overlay that is already open is a no-op (double taps).
* z-index = `30 + 10 * depth`. `#veil` sits just under the top overlay when that overlay is a sheet, so a sheet opened over the stage (the tear-up confirm) is dimmed-over and fully visible. Fixes the old bug (sheet at z 21 behind the stage at z 40).
* `html.lock` (scroll lock) is derived from `stack.length > 0` in one place (`layout()`), so it can never get stuck.
* **Back gesture / hardware back:** one history *sentinel* entry is pushed when the first overlay opens. `popstate` closes the top overlay and re-arms the sentinel while overlays remain. The sentinel is never popped programmatically, so there is no `history.back()` race. Escape does the same.
* The editor ignores veil taps; it closes with ✕, Escape, back or a swipe. Text is autosaved (`mpEditorDraft`), and a swipe is refused while a stamped seal is unconfirmed.
* While an overlay is open the page and lower overlays are `inert`; focus moves into the sheet and returns to the opener.
* Tear-up is undoable for 5 s (`state.trash`); it becomes final after that, or at the next launch.
* Async stage steps (ceremony, open animation, push result) capture `stageTok`; `closeStage()` bumps it, so a late callback can never touch a closed stage.
* Keyboard: `visualViewport` drives `--kb`/`--vh` so a sheet rides above the iOS keyboard; focused fields scroll into view.
* `fitEnv()` is a proportional fit driven by a ResizeObserver on the envelope so the envelope (including the risen letter) stays between the title and the buttons.

## Data model and migrations

`localStorage['ourPromises.v1']` (the key keeps its old name) =
`{v:2, names, seals, since, me, code, list, push, style:{wax,mono}, daily:{on,time,anniv}, couple, outbox, gone, trash?}` (`gone`: ids of torn-up promises, so they never come back from the other phone)

`promise = {id, created, text, note, who, kept, sealedAt?, mA?, mB?, sigA?, sigB?, keptAt?, keptNote?, keptPhoto?, reactions?, openedAt?, openedSent?, openedOn?, keptT?}`.
`mA/mB` are mark recipes `{p,s,dx,dy,t}`; images are regenerated deterministically (`sigA/sigB` legacy PNGs still display). Kept photos live in IndexedDB (`photo:<id>`) and travel inside backups.

`migrate()` fills missing fields and never drops unknown keys. `restore()` merges any version of a backup and never copies this device's push subscription. Tests: `tests/e2e/core.spec.js` (v0, v1, v2).

`push = {mySub, partnerSub, relay:{url,key}, announced, hello?, partnerGone?, receipts?}`

Known limitation: a promise sealed only with legacy `sigA/sigB` images cannot travel in a link.

## Link formats

* **Letter:** `#letter=<base64url(JSON)>` with `{v,id,t,n,w,c,z,f,na,nb,sa,sb,A,B}`. Unchanged. `readLetter` validates it.
* **Invitation:** `?for=jan&c=<16 characters>`. See Pairing by code.
* **Pair (old, still accepted, and used inside notifications):** `#pair=<base64url({w, s, r})>`: `w` who the sender is, `s` their push subscription, `r` optional `{url,key}` of the relay.
* * **Reaction / opened receipt:** `#react=` and `#opened=`, handled by `js/sync.js`.
* The pair payload also carries the couple id `c`; `s` may be missing when notifications are off there.

Every link goes through `handleUrl()`. On boot and on `hashchange` the hash is removed from the URL **before** handling, so a reload never replays it. Kept notes, photos and reactions are never put in letter links.

## Push design

```
A's phone ──POST /send  X-App-Key──▶ Worker ──Web Push (VAPID + aes128gcm)──▶ Apple/FCM ──▶ B's phone
A's phone ──POST /sync (encrypted)─▶ Worker ──▶ D1 mailbox ◀──POST /sync── B's phone (on opening, every 8 s while open)
```

* Secrets: `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `APP_KEY` (plus optional `APP_KEYS` during rotation). `/send` stores nothing.
* A notification is only a nudge. The mailbox (below) is what keeps the books the same, so a missed one loses nothing.
* Against a relay without a mailbox (404/501) pushes, pairing links and the service worker's `mp-inbox` still work.
* On launch the app re-subscribes if the subscription changed and tells the partner (through the mailbox, or a push if the other phone was never seen there). A `gone` partner is marked once, never retried in a loop.
* Failed sends (offline, 429, 5xx) wait in `state.outbox` (one per tag, 3 days) and are flushed on `online`, launch and visibility.
* `/send` and `/sync` are rate limited per IP, per isolate (best effort).
* Setup and key rotation: `worker/README.md`.

## Mailbox (`js/mailbox.js`)

State, not events: each install (`dev`, random) uploads its own latest copy of every promise that carries a seal, and collects every other install's copies in the same box. Anything missed earlier repairs itself on the next round.

* **Keys.** The 128-bit couple id travels only in the pairing link/notification. The phone derives from it the box name, the item ids and the AES-GCM key by hashing. The Worker gets the hashes and ciphertext, never the couple id, so D1 holds nothing readable. (A notification's text does pass through `/send` in the clear, unstored.)
* **Rows.** One per install and promise, `INSERT OR REPLACE`; the auto-increment `seq` is the cursor. Rows older than 30 days are deleted by a daily cron; a phone in use renews its rows every 20 days, so one that stayed away longer still gets everything.
* **What travels:** text, seals, sealed date, kept, opened, my reactions, and one `me` row (who, push subscription, "together since"). Kept notes, photos and unsealed drafts never leave the phone.
* **When:** at once on sealing or sending, 250 ms after any `save()` that changed something shared, on opening, on `online`, and every 8 s while visible. Fingerprints of what was uploaded (`localStorage.mpMailbox.v1`, not in backups) keep quiet rounds empty.
* **Merging:** seals are only ever added. Kept: latest change wins (`keptT`). Torn up: removes it from the other phone only if that phone has not sealed it. Rounds pause while Undo is showing.
* **Pairing** is one-link: the `me` row tells each phone the other's current subscription. A phone not seen before makes everyone upload the whole book again. Phones paired before the mailbox existed say hello once by push, and both settle on the smaller couple id.

## Pairing by code (`js/invite.js`)

The pairing details `{w, s, r, c}` (who, notification address, relay address and key, couple id) are encrypted on the phone and stored in D1 (`invites`). A code opens them. `id` and the AES key are both hashes of the code; only `id` and ciphertext reach the Worker.

| | Invitation link | Code in Settings |
|---|---|---|
| Code | 16 characters, 96 random bits | 8 characters of 30, about 39 bits |
| Stretching | none needed | PBKDF2, 1,000,000 rounds |
| Lives | 7 days; deleted when her app has paired (`/invite/done`) | 15 minutes; deleted when opened |

* `/invite` (store) needs the relay key. `/invite/open` and `/invite/done` do not: a new phone has no key yet, and knowing the code is the proof. Opening is limited to 12 tries per network in 10 minutes, counted in D1 (`tries`, a keyed hash of the network, deleted within a day), on top of the per-minute limit.
* **Safari never collects.** iOS gives Safari and the Home Screen app separate storage. Only a standalone app calls `/invite/open`. The manifest has no `start_url`, so the icon keeps the invitation's address and the app finds the code there.
* The app answers its invitation once (`localStorage.mpInvite.v1`), retries when there was no connection, never touches an existing pairing, and keeps any book already on the phone.
* Unpairing, or pairing into another couple, withdraws codes that are still on their way (repeated until the Worker heard it). A phone never uses up its own code.
* A short code is weaker by nature: whoever controls the server could, with years of computing, open a copy they kept. The invitation link's code is out of reach of that.

## Service worker and releases

Precache of every app file, served cache-first, so a release is never half old and half new. A new worker **waits**; `js/ux.js` shows "A new version is ready ♥ · Refresh". **Every release must bump `C` in `sw.js` and the `?v=` on the script tags in `index.html`, and any new file must be added to `FILES`.**

## Page contracts

| Page / overlay | Inputs | Outputs / events | May open |
|---|---|---|---|
| Home (`render`) | `state.list`, names, since, me | taps: FAB, list item, banner, ⚙️, names, sound | editor, stage, settings |
| Editor `#ed` | draft (`openEditor(p,{side,onlyMine,fromLetter})`) | `upsert` → `save`; `finish()` closes it, then ceremony (sealed now) or send-for-seal | stage (never over another sheet) |
| Stage `#stage` | `openStage(title, text)` + `makeEnv` + `actions` | `closeStage()` re-renders home | tear-up confirm `#dl` (on top) |
| Tear-up `#dl` | `askTearUp(p)` | Yes → delete, close `#dl` and stage, toast. Keep → close `#dl` only | none |
| Settings `#st` | state | names/seals/since/me save; backup/restore; letter paste → `handleUrl`; relay; enable push; pair | stage (letter paste closes settings first) |
| Receive (`receive`) | parsed letter | add-my-seal → editor (`onlyMine`); sealed → auto-merge | editor |

## Tests

See `TESTING.md`.
