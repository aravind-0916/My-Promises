# Push relay (Cloudflare Worker)

Code: `worker.js` (ES module, no dependencies).

| What | Name | Needed for |
|---|---|---|
| Secrets | `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `APP_KEY` | all pushes |
| Secret, optional | `APP_KEYS` (comma-separated) | accepting a second key while rotating |
| KV namespace binding | `COUPLES` | daily and anniversary reminders, self-repairing pairing |
| Cron trigger | `*/5 * * * *` | daily and anniversary reminders |

Secrets are set in the dashboard and never committed. Without `COUPLES` the relay still sends pushes; the app says the relay needs updating if a reminder is switched on.

## Deploy from an iPhone

1. Cloudflare dashboard → **Storage & Databases** → **KV** → **Create namespace**, name it `promises-couples`.
2. **Workers & Pages** → `promises-push` → **Settings** → **Bindings** → **Add** → **KV namespace**. Variable name `COUPLES`, namespace `promises-couples`. **Deploy**.
3. Same Worker → **Edit code** → select all, paste the whole of `worker.js` → **Deploy**.
4. **Settings** → **Triggers** (or **Trigger events**) → **Cron Triggers** → **Add** → `*/5 * * * *`.
5. Open `https://promises-push.aravind-promises.workers.dev/health`. You should see `{"ok":true,"configured":true,"reminders":true}`.

With a computer: put the namespace id in `wrangler.toml`, then `cd worker && npx wrangler deploy`.

## Rotating the app key (no downtime)

1. Make a new long random key (for example with the iPhone Passwords app). Do not put it in git.
2. Dashboard → `promises-push` → **Settings** → **Variables and Secrets** → add the secret `APP_KEYS` with the new key as its value → **Deploy**. The old and the new key both work now.
3. On one phone: app → ⚙️ → Notifications → replace the relay key with the new one → **Save**. The app sends the new key to the paired phone.
4. Tap that notification on the other phone (or open the app there while it arrives). Check that ⚙️ shows the new key. If not, type it in by hand.
5. Back in the dashboard: set `APP_KEY` to the new key and delete `APP_KEYS` → **Deploy**. The old key is now rejected.

A pairing link can only change the key for the relay address the phone already uses, never the address itself.

## Limits

* `/send` 30 requests and `/couple` 20 requests per minute per IP address (best effort, per Worker instance).
* KV free plan: the app writes only when a subscription or reminder setting changes; the cron does one `list` per tick (288 per day, limit 1000).
* Stored per couple: the two push subscriptions and reminder settings (time, on/off, "together since" date). No promise text, no names.
* Reminders are in India time (IST), in 5-minute steps.
