export const MIGRATIONS = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    mfa_enabled INTEGER NOT NULL DEFAULT 0,
    mfa_secret TEXT,
    mfa_pending_secret TEXT,
    mfa_last_step INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_activity_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT,
    revoked_at TEXT,
    revoke_reason TEXT
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    owner_user_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL,
    secret_hash TEXT NOT NULL,
    capabilities TEXT,
    metadata TEXT,
    created_at TEXT NOT NULL,
    approved_at TEXT,
    approved_by TEXT,
    revoked_at TEXT,
    revoke_reason TEXT,
    last_seen_at TEXT,
    last_ip TEXT
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    event TEXT NOT NULL,
    source TEXT NOT NULL,
    action TEXT NOT NULL,
    result TEXT NOT NULL,
    final_state TEXT,
    severity TEXT NOT NULL,
    actor TEXT,
    ip TEXT,
    details TEXT
  );
  CREATE INDEX idx_audit_ts ON audit_log(ts);
  CREATE INDEX idx_audit_event_ts ON audit_log(event, ts);
  CREATE INDEX idx_audit_severity_ts ON audit_log(severity, ts);
  CREATE INDEX idx_audit_source_ts ON audit_log(source, ts);
  CREATE INDEX idx_audit_actor_ts ON audit_log(actor, ts);

  CREATE TABLE modules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    config TEXT,
    installed_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_error TEXT
  );

  CREATE TABLE module_storage (
    module_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (module_id, key)
  );

  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    action TEXT NOT NULL,
    params TEXT,
    priority TEXT NOT NULL,
    status TEXT NOT NULL,
    result TEXT,
    error TEXT,
    origin_user_id TEXT,
    origin_device_id TEXT,
    intent TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX idx_tasks_status ON tasks(status, created_at);
  CREATE INDEX idx_tasks_target ON tasks(target_type, target_id, status);
  CREATE INDEX idx_tasks_created ON tasks(created_at);

  CREATE TABLE context_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    user_id TEXT,
    device_id TEXT,
    text TEXT NOT NULL
  );
  CREATE INDEX idx_context_notes_ts ON context_notes(ts);

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
  `,
  // v2 — RT-026 / RS-017: memoria operativa centralizada; auditoría con usuario y dispositivo explícitos.
  `
  ALTER TABLE audit_log ADD COLUMN user_name TEXT;
  ALTER TABLE audit_log ADD COLUMN device_id TEXT;
  CREATE INDEX idx_audit_user_ts ON audit_log(user_name, ts);
  CREATE INDEX idx_audit_device_ts ON audit_log(device_id, ts);

  CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_device_id TEXT,
    last_device_id TEXT,
    message_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_conversations_user ON conversations(user_id, updated_at);

  CREATE TABLE conversation_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    ts TEXT NOT NULL,
    role TEXT NOT NULL,
    device_id TEXT,
    content TEXT NOT NULL,
    task_id TEXT
  );
  CREATE INDEX idx_conversation_messages ON conversation_messages(conversation_id, id);

  CREATE TABLE memory_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    key TEXT,
    value TEXT NOT NULL,
    device_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX idx_memory_fact_key ON memory_entries(user_id, key) WHERE kind = 'fact';
  CREATE INDEX idx_memory_user_kind ON memory_entries(user_id, kind, updated_at);

  INSERT INTO memory_entries (user_id, kind, key, value, device_id, created_at, updated_at)
    SELECT user_id, 'note', NULL, text, device_id, ts, ts FROM context_notes WHERE user_id IS NOT NULL;
  DROP TABLE context_notes;
  `,

  // v3 — RT-027 / RS-018: Emisor Principal único. RS-019: antigüedad de credenciales para su renovación.
  `
  ALTER TABLE devices ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE devices ADD COLUMN credential_issued_at TEXT;
  UPDATE devices SET credential_issued_at = COALESCE(approved_at, created_at);
  `,
];
