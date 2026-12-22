# Testing

```
npm install        # once: @playwright/test 1.63
npm test           # Node unit tests (Worker, service worker) + Playwright E2E
npm run test:unit  # only the Node tests
npx playwright test --project=chromium-iphone13 -g "tear up"
```

Needs Node 22.13 or newer (`node:sqlite` stands in for D1). The site is served with `python3 -m http.server 4173` (started automatically by Playwright).

## What runs

| Suite | File |
|---|---|
| Worker, service worker (Node) | `tests/worker.test.mjs`, `tests/sw.test.mjs` |
| Core flows, two-phone push | `tests/e2e/flows.spec.js`, `push.spec.js`, `sync.spec.js` |
| Two phones through the real Worker code and a real SQLite, every notification lost | `tests/e2e/mailbox.spec.js`, `tests/d1.mjs` |
| Invitation and short code, from phones that start with nothing | `tests/e2e/invite.spec.js` |
| Migrations, backup, undo, autosave, layout | `tests/e2e/core.spec.js` |
| Art determinism, canvas effects | `tests/e2e/art.spec.js`, `fx.spec.js` |
| Envelope and sound | `tests/e2e/envelope.spec.js` |
| Gestures, onboarding, menu, update prompt | `tests/e2e/ux.spec.js` |
| Postcard, PDF, kept moments, timeline, settings | `tests/e2e/features.spec.js` |
| Performance budgets | `tests/e2e/perf.spec.js`; numbers in `PERF.md` |

Projects: `chromium-iphone13`, `chromium-se`, and `webkit-iphone13`, `webkit-se` when WebKit is installed (`npx playwright install webkit`). On Ubuntu, WebKit also needs `sudo npx playwright install-deps webkit`.

Screenshots are written to `tests/screenshots/`.

## What cannot be tested here

Real Apple push delivery, a real Home Screen install, real touch feel, VoiceOver, the Cloudflare cron, and real iPhone frame rates.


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
17. ⚙️ shows only: Together since, whose phone, the invitation, splash photo, notifications and Save backup.
18. ⚙️ → **Choose a photo of us** → Preview.
19. Turn on Airplane Mode and reopen the app: it looks the same. Turn it off.

### Two phones
20. A: ⚙️ → check the relay key is saved → **Enable notifications**. Then pair with the invitation (step 32), or with the short code:
21. A: ⚙️ → **Show our code**. B: ⚙️ → type it under "Our code" → **Pair**. Both say "Paired". B taps the 🔔 on the home screen.
22. A: write and seal a promise → **Send**. B gets a push; tap it, open the envelope, add the seal.
23. A gets "Sealed forever ♥", and "opened your promise" once B has opened the envelope.
24. B: open that promise → tap heart, hug or kiss. A gets the push and sees the emoji float.
25. A: turn on Airplane Mode, seal and send a promise → "Saved to send". Turn it off and open the app: B gets it.


### Always the same (the mailbox)
28. Both phones: open the app once after updating. ⚙️ says "Our two books stay the same, always ♥". Promises that differed before now match.
29. B: turn notifications for the app off in iPhone Settings. A: write, seal and send. B: just open the app: the promise is waiting.
30. B: seal it while A has the app open on the home screen: A sees it change by itself within about 10 seconds.
31. A: tear up a promise, then wait 5 seconds. It leaves B's book too, sealed or not. The same the other way round.

### Invitation
32. A: ⚙️ → **Send Amazing Jan the invitation** → WhatsApp shows the "My Promises" card.
33. B: open the link in Safari. Nothing pairs. **Share → Add to Home Screen**, open the new icon: "Paired with Aravi ✓", and the promises appear.
34. B: tap the 🔔 on the home screen → Allow. A's ⚙️ says "Paired with Amazing Jan ✓".
35. ⚙️ → **Unpair** (tap twice), then pair again: it works, with no duplicate notifications.
