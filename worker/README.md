# Push relay (Cloudflare Worker)

Code: `worker.js` (ES module, no dependencies). Secrets (set in the dashboard, never committed): `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `APP_KEY`.

Deploy from an iPhone: Cloudflare dashboard → Workers & Pages → `promises-push` → **Edit code** → select all, paste the whole of `worker.js` → **Deploy**.
Check: open `https://promises-push.aravind-promises.workers.dev/health`. You should see `{"ok":true,"configured":true}`.

With a computer: `cd worker && npx wrangler deploy`.
