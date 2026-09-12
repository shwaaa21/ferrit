-- Ferrit initial schema (M6 step 1).
-- Postgres-compatible subset; runs on SQLite locally and in integration tests.
-- Headers encryption (HEADERS_ENCRYPTION_KEY) is an M6 hardening follow-up;
-- headers_json is stored as plaintext JSON for now.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  hashed_password TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_members_user_id ON team_members(user_id);

CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes IN (1, 5, 15, 30, 60)),
  timeout_ms INTEGER NOT NULL,
  expected_status TEXT,
  headers_json TEXT,
  paused INTEGER NOT NULL DEFAULT 0,
  last_check_at TEXT,
  last_status TEXT CHECK (last_status IN ('up', 'down')),
  next_check_at TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_monitors_team_id ON monitors(team_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_monitors_next_check_at ON monitors(next_check_at) WHERE paused = 0 AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS check_results (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  checked_at TEXT NOT NULL,
  success INTEGER NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER NOT NULL,
  error_tag TEXT,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_check_results_monitor_id ON check_results(monitor_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS alert_channels (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (monitor_id, email)
);

CREATE TABLE IF NOT EXISTS alert_notifications (
  id TEXT PRIMARY KEY,
  monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  recipient_email TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('down', 'recovery')),
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'throttled')),
  sent_at TEXT NOT NULL,
  provider_message_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_alert_notifications_monitor_id ON alert_notifications(monitor_id, sent_at DESC);
