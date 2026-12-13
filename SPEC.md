# Linger: product spec (original design)

Working name: Linger (configurable via `APP_NAME`). A browser-based, installable
(PWA) terminal workspace whose shells run on a server and survive disconnects.

Derived from the *public concepts* of persistent-session terminals (what a user
needs), not from any vendor's code, protocol, assets or copy. All code, UI and
text here are original.

## Core concepts
- **Workspace** = a group of related work (e.g. one project). Keeps running when nobody is attached.
- **Tab** = a layout inside a workspace.
- **Pane** = one terminal (PTY). Stable ID, optional label.
- Server owns the PTYs and keeps screen state + scrollback; clients are disposable views.

## Features (v1)
1. Persistent sessions: close the browser, reopen on any device, resume with scrollback.
2. Multi-device attach: several clients can view the same pane; resize follows the active one.
3. Tabs and split panes, command palette, keyboard shortcuts, themes, font and line-height settings.
4. Pane status badges (running / waiting / done / failed) via a simple opt-in status file/escape sequence.
5. Restore after server restart: layout and cwd restored (processes restart from saved command if the user opts in).
6. PWA: installable, offline app shell, reconnect with backoff, mobile keyboard toolbar (Esc, Ctrl, Tab, arrows).
7. Auth: passkeys (WebAuthn) + TOTP fallback, invite-only signup, session management and revoke.
8. Per-user isolation: unprivileged user, bubblewrap sandbox, cgroup limits (CPU / mem / pids), no network by default (toggle by admin).
9. Admin panel: invites, users, quotas, kill sessions, audit log.
10. Landing page, pricing and docs pages, privacy and security pages.
11. Scripting API: per-user API tokens, REST + WebSocket (open pane, send keys, read screen).

## Out of scope for v1
Native apps, Lua plugins, SSH jump-host client, Tailscale integration, billing (stub plans only).

## Security baseline (not "100%": no system can honestly claim that)
- TLS only (HSTS), strict CSP (no inline script), SameSite=Strict cookies, CSRF tokens, Origin checks on WebSocket.
- Argon2id for any passwords/recovery codes; secrets encrypted at rest (AES-256-GCM, key from env, not in repo).
- Rate limiting + lockout, audit log, short-lived session tokens, refresh rotation.
- Shells never run as root; one Linux user + sandbox per account; resource caps.
- Open signup stays OFF on a shared 1 GB box; revisit with VM/container isolation.

## Stack
- Server: Node 22 (TypeScript), Fastify, `node-pty`, `ws`, SQLite (better-sqlite3), `@simplewebauthn/server`, `otplib`.
- Terminal state: server-side `@xterm/headless` + serialize addon for resume snapshots.
- Client: Vite + vanilla TS + `@xterm/xterm` (WebGL), service worker, Web App Manifest.
- Edge: nginx (existing) reverse proxy to localhost; Cloudflare in front.

## Milestones
1. Server core: auth, PTY manager, WebSocket attach/resume. Test locally.
2. Web client + PWA shell.
3. Sandbox/limits + admin + audit.
4. Landing/pricing/docs.
5. Deploy (needs your OK: nginx vhost, `bubblewrap` via sudo, systemd unit).
