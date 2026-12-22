# Push relay (Cloudflare Worker)

Code: `worker.js` (ES module, no dependencies).

| What | Name | Needed for |
|---|---|---|
| Secrets | `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`, `APP_KEY` | all pushes |
| Secret, optional | `APP_KEYS` (comma-separated) | accepting a second key while rotating |
| D1 database binding | `DB` (database `promises-mailbox`, tables in `schema.sql`) | the shared mailbox that keeps both phones the same, and invitations |
| Cron trigger | `17 21 * * *` | deleting mailbox rows older than 30 days and expired invitations |

Secrets are set in the dashboard and never committed. Without `DB` the relay still sends pushes and `/sync` and `/invite` answer 501.

## Deploy

With a computer: `cd worker && npx wrangler deploy`. For a new account first run `npx wrangler d1 create promises-mailbox`, put its id in `wrangler.toml`, then (also after `schema.sql` changes) `npx wrangler d1 execute promises-mailbox --remote --file schema.sql`.

In the dashboard: **Workers & Pages** → `promises-push` → **Edit code** → select all, paste the whole of `worker.js` → **Deploy**. Bindings, secrets and the cron stay as they are.

Then open `https://promises-push.aravind-promises.workers.dev/health`. You should see `{"ok":true,"configured":true,"mailbox":true}`.

Roll back: dashboard → `promises-push` → **Deployments** → the earlier version → **Rollback**. The app keeps working with it, without the mailbox.

## Rotating the app key (no downtime)

1. Make a new long random key (for example with the iPhone Passwords app). Do not put it in git.
2. Dashboard → `promises-push` → **Settings** → **Variables and Secrets** → add the secret `APP_KEYS` with the new key as its value → **Deploy**. The old and the new key both work now.
3. On one phone: app → ⚙️ → Notifications → replace the relay key with the new one → **Save**. The app sends the new key to the paired phone.
4. Tap that notification on the other phone (or open the app there while it arrives). Check that ⚙️ shows the new key. If not, type it in by hand.
5. Back in the dashboard: set `APP_KEY` to the new key and delete `APP_KEYS` → **Deploy**. The old key is now rejected.

A pairing link can only change the key for the relay address the phone already uses, never the address itself.

## Limits

* `/send` 30 and `/sync` 120 requests per minute per IP address (best effort, per Worker instance).
* D1 free plan: 5 million rows read and 100,000 rows written a day. An open app asks every 8 seconds (450 requests an hour of the 100,000 a day on the free plan) and reads only new rows; it writes only what changed.
* Stored: random ids, hashes, and ciphertext made on the phones. No promise text, names or subscriptions in readable form.
