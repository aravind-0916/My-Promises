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
