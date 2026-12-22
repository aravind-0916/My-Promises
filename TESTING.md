# Testing

```
npm install        # once: @playwright/test 1.63
npm test           # Node unit tests (Worker, service worker) + Playwright E2E
npm run test:unit  # only the Node tests
npx playwright test --project=chromium-iphone13 -g "tear up"
```

The site is served with `python3 -m http.server 4173` (started automatically by Playwright).

## What runs

| Suite | File |
|---|---|
| Worker, service worker (Node) | `tests/worker.test.mjs`, `tests/sw.test.mjs` |
| Core flows, two-phone push | `tests/e2e/flows.spec.js`, `push.spec.js`, `sync.spec.js` |
| Migrations, backup, undo, autosave, layout | `tests/e2e/core.spec.js` |
| Art determinism, canvas effects | `tests/e2e/art.spec.js`, `fx.spec.js` |
| Envelope and sound | `tests/e2e/envelope.spec.js` |
| Gestures, onboarding, menu, update prompt | `tests/e2e/ux.spec.js` |
| Postcard, PDF, kept moments, timeline, settings | `tests/e2e/features.spec.js` |
| Performance budgets | `tests/e2e/perf.spec.js`; numbers in `PERF.md` |

Projects: `chromium-iphone13`, `chromium-se`, and `webkit-iphone13`, `webkit-se` when WebKit is installed (`npx playwright install webkit`). On Ubuntu, WebKit also needs `sudo npx playwright install-deps webkit`.

Screenshots are written to `tests/screenshots/`.

## What cannot be tested here

Real Apple push delivery, a real Home Screen install, real touch feel, VoiceOver, Cloudflare KV and cron, and real iPhone frame rates.


## Real iPhone checklist (do these on the phones, in order)

Both phones need iOS 16.4 or newer. **A** is yours, **B** is your partner's.

### Update the app (each phone)
1. Open **My promises** from the Home Screen icon, wait 10 seconds, close it from the app switcher, open it again.
2. Do that once more and check your promises are all there. From the next release on you'll see "A new version is ready ♥ · Refresh" instead.
3. ⚙️ → **Save backup** → save it to iCloud Drive.

### Feel (phone A)
4. Close and reopen the app: no white flash. The heart slides in from the right with her name; a tune plays (on iPhone, at your first touch).
5. Balloons drift smoothly. Tap one: pop, sound and confetti, even with the silent switch on.
6. Open ⚙️, drag the sheet down a little and let go: it springs back. Flick it down: it closes.
7. Write a promise: the keyboard doesn't cover the text or make the page jump.
8. Ink, press, stamp: the print appears at once and the thud lands with the stamp.
9. Watch the envelope seal, then open it: no flicker or seam on the flap.
10. Swipe down on the envelope screen: it closes.
11. Press and hold a promise: a menu appears. Tear one up, then tap **Undo**.
12. Type a new promise, kill the app, reopen, tap **Write a promise**: your text is back.

### New features (phone A)
13. Open a sealed promise → **Save postcard** → Save Image. Look at it in Photos.
14. ⚙️ → **Download all as a PDF promise book** → wait → tap again → Save to Files → open it.
15. Mark a promise kept and add a note and a photo.
16. Tap **Memories** on the home screen and scroll.
17. ⚙️ → change the wax colour and seal letters.
18. ⚙️ → **Choose a photo of us** → Preview.
19. Turn on Airplane Mode and reopen the app: it looks the same. Turn it off.

### Two phones
20. A: ⚙️ → check the relay key is saved → **Enable notifications** → **Pair our phones** → send the link to B.
21. B: copy the link → open the Home Screen app → ⚙️ → paste under "Paste a pairing link" → **Pair** → **Enable notifications**. A gets "Paired"; tap it.
22. A: write and seal a promise → **Send**. B gets a push; tap it, open the envelope, add the seal.
23. A gets "Sealed forever ♥", and "opened your promise" once B has opened the envelope.
24. B: open that promise → tap heart, hug or kiss. A gets the push and sees the emoji float.
25. A: turn on Airplane Mode, seal and send a promise → "Saved to send". Turn it off and open the app: B gets it.

### Reminders (only after you deploy the new Worker, see worker/README.md)
26. Both: ⚙️ → turn on the daily reminder, pick a time 10 minutes from now (IST).
27. Lock both phones. Both get "Today's promise ♥" within 5 minutes of that time.
28. Send Jan the invitation (⚙️ → **Send … the invitation**). On her phone: open the link, check ⚙️ shows the phone as hers, then **Share → Add to Home Screen**.
29. ⚙️ → **Unpair** (tap twice), then pair again: it works, with no duplicate notifications.
