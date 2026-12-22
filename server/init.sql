CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    totp_enc TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    plan TEXT NOT NULL DEFAULT 'free',
    password_hash TEXT,
    settings TEXT NOT NULL DEFAULT '{}',
    local_shell INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS invites (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at BIGINT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    ua TEXT
);

CREATE TABLE IF NOT EXISTS audit (
    id BIGSERIAL PRIMARY KEY,
    ts BIGINT NOT NULL,
    user_id TEXT,
    event TEXT NOT NULL,
    detail TEXT
);

CREATE TABLE IF NOT EXISTS login_fail (
    key TEXT PRIMARY KEY,
    n INTEGER NOT NULL,
    until BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS ssh_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 22,
    username TEXT NOT NULL,
    key_enc TEXT,
    pub TEXT,
    remote TEXT NOT NULL DEFAULT 'none',
    created_at BIGINT NOT NULL,
    last_used BIGINT,
    grp TEXT NOT NULL DEFAULT '',
    favorite INTEGER NOT NULL DEFAULT 0,
    theme TEXT NOT NULL DEFAULT '',
    via TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS ssh_profiles_user ON ssh_profiles(user_id);

CREATE TABLE IF NOT EXISTS connectors (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at BIGINT NOT NULL,
    last_seen BIGINT
);

CREATE INDEX IF NOT EXISTS connectors_user ON connectors(user_id);

CREATE TABLE IF NOT EXISTS passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    pub TEXT NOT NULL,
    counter BIGINT NOT NULL,
    transports TEXT,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS challenges (
    key TEXT PRIMARY KEY,
    challenge TEXT NOT NULL,
    expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS snippets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    grp TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS snippets_user ON snippets(user_id);

CREATE TABLE IF NOT EXISTS inquiries (
    id TEXT PRIMARY KEY,
    created_at BIGINT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    company TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    seats BIGINT,
    country TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'web',
    user_id TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS inquiries_time ON inquiries(created_at);

CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY,
    pane_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT '',
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_setup (
    id INTEGER PRIMARY KEY CHECK (id = 1)
);

INSERT INTO admin_setup (id)
SELECT 1 WHERE EXISTS (SELECT 1 FROM users WHERE role = 'admin')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS app_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    platform TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    sharing INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    last_seen BIGINT,
    expires_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS app_devices_user ON app_devices(user_id);

CREATE TABLE IF NOT EXISTS recovery_codes (
    code_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    used_at BIGINT
);

CREATE INDEX IF NOT EXISTS recovery_codes_user ON recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS orgs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    require_passkey INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_members (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    joined_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS org_members_org ON org_members(org_id);

CREATE TABLE IF NOT EXISTS org_invites (
    token_hash TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_tokens (
    device_id TEXT PRIMARY KEY REFERENCES app_devices(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    token TEXT NOT NULL,
    created_at BIGINT NOT NULL
);
