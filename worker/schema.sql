-- The shared mailbox (D1 binding DB). Every column a phone writes is a hash or ciphertext.
CREATE TABLE IF NOT EXISTS mailbox (
  seq  INTEGER PRIMARY KEY AUTOINCREMENT,
  box  TEXT NOT NULL,
  dev  TEXT NOT NULL,
  id   TEXT NOT NULL,
  data TEXT NOT NULL,
  at   INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS mailbox_item ON mailbox (box, dev, id);
CREATE INDEX IF NOT EXISTS mailbox_seq ON mailbox (box, seq);
CREATE INDEX IF NOT EXISTS mailbox_at ON mailbox (at);

-- Pairing details waiting for the other phone: `id` and `data` both come from the code, which never reaches the server.
CREATE TABLE IF NOT EXISTS invites (
  id   TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  once INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  exp  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS invites_exp ON invites (exp);
-- How often a network has tried codes in the current ten minutes (who = keyed hash of its address).
CREATE TABLE IF NOT EXISTS tries (
  who TEXT NOT NULL,
  win INTEGER NOT NULL,
  n   INTEGER NOT NULL,
  PRIMARY KEY (who, win)
);
