const { defineConfig, devices } = require('@playwright/test');
const iphone13 = devices['iPhone 13'];
const se = devices['iPhone SE'];
const chromeOpts = (d) => ({ viewport: d.viewport, userAgent: d.userAgent, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const projects = [
  { name: 'chromium-iphone13', use: { browserName: 'chromium', ...chromeOpts(iphone13) } },
  { name: 'chromium-se', use: { browserName: 'chromium', ...chromeOpts(se) } },
];
// WebKit is the closest engine to iPhone Safari. It only runs where the browser is installed
// (`npx playwright install webkit`); the sandbox this was built in could not download it.
const fs = require('fs');
let webkitInstalled = false;
try { webkitInstalled = fs.existsSync(require('@playwright/test').webkit.executablePath()); } catch (e) {}
if (webkitInstalled && !process.env.NO_WEBKIT) {
  projects.push({ name: 'webkit-iphone13', use: { ...iphone13 } }, { name: 'webkit-se', use: { ...se } });
}
module.exports = defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  retries: 0,
  workers: 1, // one at a time: the long-task timing test must not compete for CPU
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173', serviceWorkers: 'block', trace: 'off' },
  webServer: { command: 'python3 -m http.server 4173', url: 'http://localhost:4173/index.html', reuseExistingServer: true, timeout: 20000 },
  projects,
});
