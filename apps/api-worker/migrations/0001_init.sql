CREATE TABLE IF NOT EXISTS developers (
  id TEXT PRIMARY KEY,
  github_id INTEGER UNIQUE,
  github_login TEXT,
  email TEXT NOT NULL,
  email_sha256 TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  developer_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_otps (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS games (
  slug TEXT PRIMARY KEY,
  developer_id TEXT NOT NULL,
  active_version TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review',
  issue_number INTEGER,
  size_bytes INTEGER NOT NULL,
  size_tier TEXT NOT NULL,
  category TEXT NOT NULL,
  orientation TEXT NOT NULL,
  controls_json TEXT NOT NULL,
  built_with TEXT,
  sdk_enabled INTEGER NOT NULL DEFAULT 0,
  i18n_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  published_at TEXT
);

CREATE TABLE IF NOT EXISTS game_versions (
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  developer_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'validating',
  size_bytes INTEGER NOT NULL,
  unzipped_bytes INTEGER NOT NULL DEFAULT 0,
  size_tier TEXT NOT NULL,
  bundle_sha256 TEXT,
  manifest_json TEXT,
  rejection_reason TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  PRIMARY KEY (slug, version)
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  developer_id TEXT NOT NULL,
  r2_staging_key TEXT NOT NULL,
  expected_size_bytes INTEGER NOT NULL,
  terms_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'initiated',
  error_message TEXT,
  receipt_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  receipt_id TEXT PRIMARY KEY,
  game_slug TEXT NOT NULL,
  version TEXT NOT NULL,
  bundle_sha256 TEXT NOT NULL,
  developer_id TEXT NOT NULL,
  developer_github_id INTEGER,
  developer_login TEXT,
  developer_email TEXT NOT NULL,
  email_sha256 TEXT NOT NULL,
  terms_version TEXT NOT NULL,
  developer_share REAL NOT NULL,
  terms_sha256 TEXT NOT NULL,
  platform_pubkey_id TEXT NOT NULL,
  signature TEXT NOT NULL,
  issued_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_daily (
  day TEXT NOT NULL,
  game_slug TEXT NOT NULL,
  loads INTEGER NOT NULL DEFAULT 0,
  starts INTEGER NOT NULL DEFAULT 0,
  total_play_seconds INTEGER NOT NULL DEFAULT 0,
  restarts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, game_slug)
);
