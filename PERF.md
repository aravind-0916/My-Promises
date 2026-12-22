# Performance

Target: 60 fps on an iPhone 12-class phone, no frame over 16 ms during animation, no long task over 50 ms.

**Status: met in desktop Chromium without throttling; not fully met under CPU x4; not yet measured on a real iPhone.**

## How it was measured
`tests/perf/measure.js`, on one Linux PC, headless, before = commit `db3fa1e`, after = this release. Frames are counted with `requestAnimationFrame`.
`worst` is the longest frame in ms, `drop` the number of missed frames, `task` the longest long task (Chromium only).

```
python3 -m http.server 4173
node tests/perf/measure.js http://localhost:4173/index.html chromium after 4     # or 1 for unthrottled
node tests/perf/measure.js http://localhost:4173/index.html webkit after
```

## Chromium, unthrottled
| Animation | fps before → after | worst before → after | drop before → after |
|---|---|---|---|
| Splash | 60 → 60 | 16.8 → 16.8 | 0 → 0 |
| Balloons (home idle) | 60 → 60 | 16.8 → 16.8 | 0 → 0 |
| Sheet open | 60 → 60 | 16.8 → 16.8 | 0 → 0 |
| Stamp | 60 → 60 | 16.8 → 16.8 | 0 → 0 |
| Ceremony | 59.2 → 60 | 50 → 16.8 | 2 → 0 |
| Open envelope | 60 → 60 | 16.8 → 16.8 | 0 → 0 |
| List scroll (40) | 60 → 60 | 16.8 → 16.8 | 0 → 0 |

## Chromium, CPU x4
| Animation | fps | worst | drop | task |
|---|---|---|---|---|
| Splash | 60 → 58.9 | 16.8 → 33.3 | 0 → 2 | 0 → 0 |
| Balloons | 60 → 60 | 16.8 → 16.8 | 0 → 0 | 0 → 0 |
| Sheet open | 54.9 → 55.1 | 66.6 → 66.6 | 4 → 4 | 64 → 0 to 57 |
| Stamp | 57.9 → 58.7 | 33.4 → 33.4 | 4 → 3 | 0 → 0 |
| Ceremony | 54.6 → 53 | 200 → 100 | 14 → 18 | 180 → **89** |
| Open envelope | 58.6 → 57.9 | 50 → 50 | 2 → 3 | 50 → 0 |
| List scroll (40) | 55 → 51.7 | 33.4 → 50.1 | 9 → 16 | 0 → 0 |

## WebKit, unthrottled
Headless WebKit on Linux draws in software, so compare the two columns; do not read them as iPhone numbers.

| Animation | fps before → after | worst before → after |
|---|---|---|
| Splash | 27 → 44.8 | 42 → 117 |
| Balloons | 44.4 → 40.3 | 28 → 47 |
| Sheet open | 23.8 → 28.6 | 302 → 294 |
| Stamp | 33.4 → 42.4 | 323 → 202 |
| Ceremony | 6.4 → 23.2 | 1360 → 553 |
| Open envelope | 17.3 → 51.4 | 578 → 104 |
| List scroll (40) | 17.7 → 16.6 | 237 → 204 |

## Known gaps
* **Sheet open at x4:** varies between runs. One run had no long task; the QA pass measured 53 to 57 ms, over the 50 ms target.
* **Ceremony at x4:** one ~90 ms task remains while the envelope is built.
* **List scroll at x4:** slightly more dropped frames than before. Not yet investigated.
* **Splash and balloons in software WebKit:** canvas drawing costs more there than the old DOM version did in the worst frame.
* **Boot:** the first layout of the page is one task of roughly 90 ms in headless Chromium (about the same as before). The first paint itself is much earlier, because fonts no longer come from Google.
* **WebKit CPU x4:** Playwright cannot throttle WebKit. `tests/perf/run-webkit.sh` caps the process at 25% of a core instead, but with software rendering that gave under 2 fps both before and after, so those numbers are not usable.

## Measure on your iPhone
### The quick way: the built-in overlay
1. In Safari on the iPhone, open the site with `?debug=1` at the end.
2. Use the app. The corner overlay shows fps, long tasks and dropped frames.

### Web Inspector from Linux
The Home Screen app may not be listed; use a Safari tab. Not tried on this machine or your phone.
1. `sudo apt install usbmuxd libimobiledevice-utils`, and install `ios-webkit-debug-proxy` (package or from https://github.com/google/ios-webkit-debug-proxy).
2. iPhone: Settings → Apps → Safari → Advanced → **Web Inspector** on.
3. Connect by cable, unlock, tap **Trust**. `idevice_id -l` should print an ID.
4. Get the WebKit inspector front end: `git clone https://github.com/HimbeersaftLP/ios-safari-remote-debug-kit`, then `cd ios-safari-remote-debug-kit/src && ./generate.sh`.
5. Open the site in Safari on the phone, run `./start.sh`, then open http://localhost:8080/ on the PC and pick the page.
6. Timelines tab → record → seal a promise → stop. Look for frames over 16 ms and long scripts.

Chrome DevTools can also connect to the proxy but lags behind current Safari.
