// A stand-in for Cloudflare D1 with the real schema on a real SQLite (Node's own), so the Worker's SQL is truly run.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    all: async () => ({ success: true, results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }),
    first: async () => { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
    run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
  });
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => { db.exec('BEGIN'); try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    count: () => db.prepare('SELECT COUNT(*) AS n FROM mailbox').get().n,
    dump: () => JSON.stringify(['mailbox', 'invites', 'tries'].map((t) => db.prepare('SELECT * FROM ' + t).all())),
    exec: (sql) => db.exec(sql),
    invites: () => db.prepare('SELECT * FROM invites').all().map((r) => ({ ...r })),
    plan: (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...(sql.match(/\?/g) || []).map(() => 1)).map((r) => r.detail).join('; '),
  };
}
