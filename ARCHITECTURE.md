# My promises: architecture

Plain HTML/CSS/JS served as-is by GitHub Pages. No build step. Offline via `sw.js`.

## Modules

| File | Role |
|---|---|
| `index.html` | Markup + CSS: splash, `main#home`, FAB, sheets (`#ed` editor, `#st` settings, `#dl` tear-up confirm), `#veil`, `#stage`, toast, balloons |
| `app.js` | All app logic (one IIFE). Exposes a small `window.MP` for tests |
| `envelope.js` | `window.Envelope` (`create`, `thumb`): envelope art and animation. API unchanged |
| `sound.js` | `window.SFX`: synthesized sounds. API unchanged |
| `sw.js` | Precache + network-first fetch, **push** and **notificationclick** handlers |
| `worker/worker.js` | Cloudflare Worker: stateless Web Push relay (`GET /health`, `POST /send`) |

The live-sync (Firebase) code was removed; the `code` field in saved data is kept untouched so nothing is lost.

## Overlay manager (`app.js`)

One stack holds every overlay (sheets and the stage). The last one opened is on top.

* `openOverlay(el)` / `closeOverlay(el)` / `closeTop()` / `closeAll()`; opening an overlay that is already open is a no-op (double taps).
* z-index = `30 + 10 * depth`. `#veil` sits just under the top overlay when that overlay is a sheet, so a sheet opened over the stage (the tear-up confirm) is dimmed-over and fully visible. Fixes the old bug (sheet at z 21 behind the stage at z 40).
* `html.lock` (scroll lock) is derived from `stack.length > 0` in one place (`layout()`), so it can never get stuck.
* **Back gesture / hardware back:** one history *sentinel* entry is pushed when the first overlay opens. `popstate` closes the top overlay and re-arms the sentinel while overlays remain. The sentinel is never popped programmatically, so there is no `history.back()` race. Escape does the same.
* The editor ignores veil taps (a stray tap must not lose a draft); it closes with ✕, Escape or back.
* Async stage steps (ceremony, open animation, push result) capture `stageTok`; `closeStage()` bumps it, so a late callback can never touch a closed stage.
* Keyboard: `visualViewport` drives `--kb`/`--vh` so a sheet rides above the iOS keyboard; focused fields scroll into view.
* `fitEnv()` is a proportional fit driven by a ResizeObserver on the envelope so the envelope (including the risen letter) stays between the title and the buttons.

## Data model and migrations

`localStorage['ourPromises.v1']` = `{names:{a,b}, seals:{a,b}, since, me:'a'|'b', code, list:[promise], push:{…}}`

`promise = {id, created, text, note, who, kept, sealedAt?, mA?, mB?, sigA?, sigB?}`. `mA/mB` are mark recipes `{p,s,dx,dy,t}` (thumbprint seed, seal seed, offset, seal text) and the images are regenerated deterministically. `sigA/sigB` are legacy PNG data URLs and are still displayed. A promise is sealed when both marks exist.

`migrate(saved)` runs on load: fills missing top-level fields and per-promise defaults, keeps every unknown key (`sigA`, `code`, …). Old saves without `push` just get `push:{}`. Nothing is ever dropped.

`push = {mySub, partnerSub, relay:{url,key}, announced}`

Known limitation: a promise sealed only with legacy `sigA/sigB` images cannot travel in a link (images are not in the link format).

## Link formats

* **Letter:** `#letter=<base64url(JSON)>` with `{v,id,t,n,w,c,z,f,na,nb,sa,sb,A,B}`. Unchanged. `readLetter` validates it.
* **Pair:** `#pair=<base64url({w, s, r})>`: `w` who the sender is, `s` their push subscription, `r` optional `{url,key}` of the relay.
* Every link goes through `handleUrl()`. On boot and on `hashchange` the hash is removed from the URL **before** handling, so a reload never replays it.

## Push design

```
A's phone ──POST /send {subscription(B), title, body, url, tag}  X-App-Key──▶ Worker ──Web Push (VAPID + aes128gcm)──▶ Apple/FCM ──▶ B's phone
```

* The Worker holds secrets `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `APP_KEY`. It stores nothing. It encrypts (RFC 8291), signs a VAPID ES256 JWT (RFC 8292), checks CORS (only `https://aravind-0916.github.io`), the app key, size (< 3.5 KB plaintext, so the encrypted body is < 4 KB) and that the endpoint is a known push service over https (no SSRF). It returns the push service's status (`gone:true` for 404/410).
* The app key is **not in the repo**. It is typed once into Settings ▸ Notifications and carried to the partner inside the pairing link. The relay URL is public and defaulted in `app.js`.
* **Subscribe:** user tap on “Enable notifications” → `Notification.requestPermission()` → `pushManager.subscribe({userVisibleOnly:true, applicationServerKey})`. Unsupported outside a Home Screen app or before iOS 16.4: Settings explains what to do.
* **Pairing:** “Pair with partner” shares `#pair=`. Opening/pasting it stores `partnerSub`, learns the relay, sets `me` to the other person, and pushes our own subscription back (a notification “Paired”) so the partner's phone completes pairing when tapped.
* **Sending:** after the first seal: push “💌 X sent you a promise to seal” with the `#letter=` URL. After the final seal by the receiver: “Sealed forever ♥”. No pairing or relay failure → the share sheet as before.
* **sw.js:** `push` always shows a notification (iOS requirement) with icon, badge, per-promise `tag`, `data.url`, and tells open windows. `notificationclick` focuses an open window and posts `{type:'open', letter:url}`, otherwise `clients.openWindow(url)`. The app's `message` handler calls `handleUrl()`; a push arriving while an overlay is open only shows a toast (never interrupts stamping).
* **Receiving a sealed letter** auto-merges it (`mergeLetter`), shows the closed envelope and a toast.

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
