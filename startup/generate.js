#!/usr/bin/env node
/* Regenerates the iOS launch images (apple-touch-startup-image) in this folder.
 *   node startup/generate.js
 * Each image is a Playwright screenshot of a tiny template: the app's dark background, the wax crest and
 * "My promises" in Playfair Display (the self-hosted font), then palette-quantised with ImageMagick if present. */
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { chromium } = require('@playwright/test');
const ROOT = path.join(__dirname, '..');
// [file, css width, css height, device pixel ratio]  (portrait)
const SIZES = [
  ['launch-750x1334.png', 375, 667, 2],   // iPhone SE 2/3, 8, 7, 6s
  ['launch-1242x2208.png', 414, 736, 3],  // iPhone 8 Plus, 7 Plus
  ['launch-1125x2436.png', 375, 812, 3],  // iPhone X, XS, 11 Pro, 12 mini, 13 mini
  ['launch-828x1792.png', 414, 896, 2],   // iPhone XR, 11
  ['launch-1170x2532.png', 390, 844, 3],  // iPhone 12, 12 Pro, 13, 13 Pro, 14
  ['launch-1284x2778.png', 428, 926, 3],  // iPhone 12/13 Pro Max, 14 Plus
  ['launch-1179x2556.png', 393, 852, 3],  // iPhone 14 Pro, 15, 15 Pro, 16
  ['launch-1290x2796.png', 430, 932, 3],  // iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
];
const font = fs.readFileSync(path.join(ROOT, 'fonts', 'playfair-italic-latin.woff2')).toString('base64');
const html = `<!DOCTYPE html><html><head><style>
@font-face{font-family:PD;font-style:italic;font-weight:600 700;src:url(data:font/woff2;base64,${font}) format('woff2')}
html,body{margin:0;height:100%;background:#0f0b0d;overflow:hidden}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding-bottom:6vh;box-sizing:border-box}
svg{width:104px;height:104px}
h1{margin:0;font:italic 600 38px/1.1 PD,Georgia,serif;color:#f5e3c3;letter-spacing:-.01em}
</style></head><body>
<svg viewBox="0 0 120 120"><defs><linearGradient id="cg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7e4c2"/><stop offset=".5" stop-color="#eec3aa"/><stop offset="1" stop-color="#c47f78"/></linearGradient>
<radialGradient id="wx" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#d6375f"/><stop offset=".6" stop-color="#9b1236"/><stop offset="1" stop-color="#5e0a20"/></radialGradient></defs>
<path d="M60 8c6 0 8 5 13 6s10-3 14 1 1 9 4 13 9 4 10 10-4 8-4 13 5 8 3 13-8 5-11 9-1 10-6 12-9-2-14 0-6 7-12 7-8-5-13-6-10 3-14-1-1-9-4-13-9-4-10-10 4-8 4-13-5-8-3-13 8-5 11-9 1-10 6-12 9 2 14 0 6-7 12-7z" fill="url(#wx)"/>
<circle cx="60" cy="60" r="34" fill="none" stroke="#f3a7b8" stroke-opacity=".45" stroke-width="1.5"/>
<path d="M60 80C42 68 36 58 40 49c4-8 14-8 20 0 6-8 16-8 20 0 4 9-2 19-20 31z" fill="url(#cg)"/>
<ellipse cx="44" cy="36" rx="12" ry="6" fill="#fff" opacity=".18" transform="rotate(-30 44 36)"/></svg>
<h1>My promises</h1></body></html>`;
(async () => {
  const browser = await chromium.launch();
  let hasIM = true; try { execFileSync('convert', ['-version']); } catch (e) { hasIM = false; }
  for (const [file, w, h, dpr] of SIZES) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
    await page.setContent(html); await page.evaluate(() => document.fonts.ready);
    const out = path.join(__dirname, file);
    await page.screenshot({ path: out });
    await page.close();
    if (hasIM) execFileSync('convert', [out, '-strip', '-dither', 'None', '-colors', '96', '-define', 'png:compression-level=9', 'PNG8:' + out]);
    console.log(file, fs.statSync(out).size, 'bytes');
  }
  await browser.close();
})();
