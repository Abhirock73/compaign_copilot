-- Campaign Copilot schema. Idempotent: safe to run on every start.
-- Timestamps are ISO 8601 UTC strings.

CREATE TABLE IF NOT EXISTS brands (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id       INTEGER NOT NULL REFERENCES brands(id),
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  password_hash  TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS participants (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id    INTEGER NOT NULL REFERENCES brands(id),
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (brand_id, email)
);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id    INTEGER NOT NULL REFERENCES brands(id),
  title       TEXT NOT NULL,
  date        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS attendance (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id  INTEGER NOT NULL REFERENCES participants(id),
  event_id        INTEGER NOT NULL REFERENCES events(id),
  attended        INTEGER NOT NULL CHECK (attended IN (0, 1)),
  UNIQUE (participant_id, event_id)
);

CREATE TABLE IF NOT EXISTS reviews (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  participant_id  INTEGER NOT NULL REFERENCES participants(id),
  event_id        INTEGER NOT NULL REFERENCES events(id),
  date            TEXT NOT NULL,
  UNIQUE (participant_id, event_id)
);

-- campaigns.status is only ever draft | approved | sent.
-- "Queued / Sending / Failed" labels are derived from the jobs table in the UI.
CREATE TABLE IF NOT EXISTS campaigns (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id              INTEGER NOT NULL REFERENCES brands(id),
  event_id              INTEGER REFERENCES events(id),
  name                  TEXT NOT NULL,
  subject               TEXT NOT NULL,
  message               TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'sent')),
  created_by_admin_id   INTEGER NOT NULL REFERENCES admins(id),
  approved_by_admin_id  INTEGER REFERENCES admins(id),
  approved_at           TEXT,
  sent_at               TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Recipients are a snapshot taken when the draft is created.
CREATE TABLE IF NOT EXISTS campaign_recipients (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id     INTEGER NOT NULL REFERENCES campaigns(id),
  participant_id  INTEGER NOT NULL REFERENCES participants(id),
  UNIQUE (campaign_id, participant_id)
);

-- Simulated sending: a row here IS the "send". UNIQUE makes retries safe.
CREATE TABLE IF NOT EXISTS delivery_logs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id        INTEGER NOT NULL REFERENCES brands(id),
  campaign_id     INTEGER NOT NULL REFERENCES campaigns(id),
  participant_id  INTEGER NOT NULL REFERENCES participants(id),
  status          TEXT NOT NULL CHECK (status IN ('sent')),
  sent_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (campaign_id, participant_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id      INTEGER NOT NULL REFERENCES brands(id),
  type          TEXT NOT NULL,
  payload_json  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 3,
  last_error    TEXT,
  run_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  locked_at     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS tool_call_logs (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  brand_id              INTEGER NOT NULL REFERENCES brands(id),
  admin_id              INTEGER NOT NULL REFERENCES admins(id),
  user_message          TEXT,
  tool_name             TEXT NOT NULL,
  sanitized_input_json  TEXT,
  result_summary_json   TEXT,
  status                TEXT NOT NULL CHECK (status IN ('success', 'blocked', 'error')),
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Indexes (every lookup is brand-scoped or follows a foreign key)
CREATE INDEX IF NOT EXISTS idx_admins_brand          ON admins(brand_id);
CREATE INDEX IF NOT EXISTS idx_participants_brand    ON participants(brand_id);
CREATE INDEX IF NOT EXISTS idx_events_brand          ON events(brand_id);
CREATE INDEX IF NOT EXISTS idx_attendance_event      ON attendance(event_id);
CREATE INDEX IF NOT EXISTS idx_reviews_event         ON reviews(event_id);
CREATE INDEX IF NOT EXISTS idx_campaigns_brand       ON campaigns(brand_id, status);
CREATE INDEX IF NOT EXISTS idx_recipients_campaign   ON campaign_recipients(campaign_id);
CREATE INDEX IF NOT EXISTS idx_delivery_brand        ON delivery_logs(brand_id, campaign_id);
CREATE INDEX IF NOT EXISTS idx_jobs_claim            ON jobs(status, run_at);
CREATE INDEX IF NOT EXISTS idx_jobs_brand            ON jobs(brand_id);
CREATE INDEX IF NOT EXISTS idx_toollogs_brand        ON tool_call_logs(brand_id, created_at);
