-- Schema D1 (CONTRACTS §7). Chạy lại file này sẽ XOÁ dữ liệu cũ.
DROP TABLE IF EXISTS transactions;
DROP TABLE IF EXISTS alerts;
DROP TABLE IF EXISTS notify_state;
DROP TABLE IF EXISTS batch_runs;

CREATE TABLE transactions (
  tx_id            TEXT PRIMARY KEY,
  run_id           TEXT,
  account_id       TEXT    NOT NULL,
  to_account       TEXT    NOT NULL,
  amount           INTEGER NOT NULL,
  device_id        TEXT    NOT NULL,
  sent_at          INTEGER,
  received_at      INTEGER NOT NULL,
  country          TEXT,
  colo             TEXT,
  asn              INTEGER,
  site             TEXT    NOT NULL DEFAULT 'edge', -- edge|central
  inline_decision  TEXT    NOT NULL,  -- allow|flag|block|skipped|degraded
  inline_score     REAL,
  via              TEXT    NOT NULL,  -- queue|direct
  stored_at        INTEGER NOT NULL
);
CREATE INDEX idx_tx_account_time ON transactions(account_id, received_at, tx_id);
CREATE INDEX idx_tx_run          ON transactions(run_id, received_at);
CREATE INDEX idx_tx_time         ON transactions(received_at);

CREATE TABLE alerts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id           TEXT    NOT NULL,
  run_id          TEXT,
  account_id      TEXT    NOT NULL,
  tier            TEXT    NOT NULL,   -- edge|stream|batch
  rule            TEXT    NOT NULL,
  detail          TEXT,               -- JSON
  amount          INTEGER,
  tx_received_at  INTEGER NOT NULL,
  detected_at     INTEGER NOT NULL,
  notified_at     INTEGER,
  UNIQUE (tx_id, tier, rule)
);
CREATE INDEX idx_alerts_run  ON alerts(run_id, tier);
CREATE INDEX idx_alerts_time ON alerts(detected_at);
CREATE INDEX idx_alerts_tx   ON alerts(tx_id);

CREATE TABLE notify_state (
  account_id    TEXT PRIMARY KEY,
  last_sent_at  INTEGER NOT NULL
);

CREATE TABLE batch_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  trigger       TEXT    NOT NULL,     -- cron|manual
  window_start  INTEGER NOT NULL,
  window_end    INTEGER NOT NULL,
  started_at    INTEGER NOT NULL,
  finished_at   INTEGER,
  tx_scanned    INTEGER,
  alerts_new    INTEGER
);
