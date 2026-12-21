# Testing

```
npm install        # once: @playwright/test 1.63
npm test           # Node unit tests (Worker, service worker) + Playwright E2E
npm run test:unit  # only the Node tests
npx playwright test --project=chromium-iphone13 -g "tear up"
```

The site is served with `python3 -m http.server 4173` (started automatically by Playwright).

## What runs

| Suite | File | Notes |
|---|---|---|
| Worker | `tests/worker.test.mjs` | Plain Node/WebCrypto, mocked push service. RFC 8291 encryption checked against the reference library `http_ece` and an independent decryptor, VAPID JWT signature verified, CORS, `X-App-Key`, size limits, endpoint allow-list, status pass-through, CPU time per message |
| Service worker | `tests/sw.test.mjs` | `push` and `notificationclick` against stubbed SW globals |
| E2E flows | `tests/e2e/flows.spec.js` | First launch, create+seal, viewer, double-tap/mid-animation, tear-up (visible, on top, keep/delete, back button), draft, two-phone send-for-seal in separate browser contexts, settings, backup/restore, overflow on every sheet, overlay invariants, `#letter=` replay, balloons, 375×667 and 390×664 stage layout, legacy `sigA/sigB` saves, letter pack/merge/determinism |
| Push E2E | `tests/e2e/push.spec.js` | Two phones paired through a mocked relay, notification-click message → envelope, final-seal push, fallback to share sheet, push never interrupts an open editor |
| Performance | `tests/e2e/perf.spec.js` | PerformanceObserver: no long task > 50 ms while stamping and during the ceremony; only transform/opacity/filter animations |

Every E2E flow asserts there are no console errors. `expectClean()` asserts that no veil, no `html.lock`, no open sheet and an empty overlay stack remain.

Projects (`playwright.config.js`): `chromium-iphone13` (390×844), `chromium-se` (375×667), and, **when WebKit is installed**, `webkit-iphone13` and `webkit-se`. WebKit is auto-detected: install it with `npx playwright install webkit` (the sandbox this was built in blocked that download, so **WebKit has not been run yet**; run it on your Linux PC).

Screenshots of every major screen are written to `tests/screenshots/` (one per project).

## What cannot be tested here

* Real push delivery (Apple Push Service) and a real Home Screen install: the subscription, permission and `navigator.standalone` are faked in tests; the Worker's output is verified byte-for-byte instead. See the real-device checklist below.

## Real-device checklist (two iPhones, iOS 16.4+)

1. On both phones: Safari → open the site → Share → **Add to Home Screen**. Open the app **from the Home Screen icon**.
2. His phone: ⚙️ → Notifications → paste the **relay key** (`APP_KEY`) → Save → **Enable notifications** → Allow.
3. His phone: **Pair with partner** → send the link to Jan in Messages.
4. Her phone: tap the link. It opens in Safari, so copy it → open the Home Screen app → ⚙️ → paste into “Paste a pairing link” → Pair. Then **Enable notifications** → Allow. His phone gets a “Paired” notification; tap it.
5. His phone: write a promise → seal ARAV → “Send to her”. Her phone shows “💌 Stupid man sent you a promise to seal”.
6. Tap it: the app opens on the closed envelope. Open → Add my seal → stamp → Seal forever.
7. His phone gets “Sealed forever ♥”. Tap it: the sealed promise is in his list.
8. Repeat in the other direction.
