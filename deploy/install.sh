#!/usr/bin/env bash
# Installs or upgrades a Linger server on Ubuntu 22.04+ or Debian 12+ (x64 or arm64).
#   sudo ./deploy/install.sh terminal.example.com              with automatic HTTPS (Caddy)
#   sudo ./deploy/install.sh terminal.example.com --no-proxy   you run your own HTTPS proxy to 127.0.0.1:4100
#   sudo ./deploy/install.sh --rollback                        return to the version before the last upgrade
# Run it from an unpacked linger-server release. Upgrades keep open terminals running.
set -euo pipefail
NODE_VERSION=22.24.0
ROOT=/opt/linger DATA=/var/lib/linger BACKUPS=/var/lib/linger-backups ENV=/etc/linger.env PORT=4100
say() { printf '\n== %s\n' "$*"; }
die() { echo "error: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run with sudo"
command -v systemctl >/dev/null || die "systemd is required"

healthy() {
  local end=$((SECONDS + 90))
  while [ $SECONDS -lt $end ]; do
    sleep 1
    [ "$(curl -s -m 5 -o /dev/null -w '%{http_code}' "127.0.0.1:$PORT/healthz")" = 200 ] &&
      ss -x state connected | grep "$DATA/ptyd.sock" >/dev/null && return 0
  done
  return 1
}
use() { ln -sfn "$1" "$ROOT/.next"; mv -T "$ROOT/.next" "$ROOT/current"; }
OLD="$(readlink "$ROOT/current" 2>/dev/null || true)"

if [ "${1:-}" = --rollback ]; then
  PREV="$(readlink "$ROOT/previous" 2>/dev/null || true)"; [ -d "$PREV" ] || die "there is no earlier version"
  use "$PREV"; ln -sfn "$OLD" "$ROOT/previous"; systemctl restart linger
  healthy || die "the earlier version is not healthy: journalctl -u linger -n 50"
  echo "now running $PREV"; exit 0
fi

DOMAIN="${1:-}"; PROXY=1; [ "${2:-}" != --no-proxy ] || PROXY=0
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "usage: sudo $0 terminal.example.com [--no-proxy]"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$SRC/client/dist/app.html" ] || die "client/dist is missing. Use a linger-server release, or build it: cd client && npm ci && npm run build"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$SRC/server/package.json")"; [ -n "$VERSION" ] || die "cannot read the version"
if [ -f "$ENV" ] && ! grep -qx "KESTREL_ORIGIN=https://$DOMAIN" "$ENV"; then
  die "this server is set up for a different address ($(sed -n 's/^KESTREL_ORIGIN=//p' "$ENV")). Changing it invalidates passkeys; edit $ENV yourself if you mean to."
fi
if [ ! -f "$ENV" ] && ss -ltn "sport = :$PORT" | grep LISTEN >/dev/null; then die "something already uses port $PORT"; fi

say "System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq bubblewrap openssh-client curl ca-certificates xz-utils openssl iproute2 >/dev/null

say "Service user"
id linger >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin linger
install -d -m 755 "$ROOT" "$ROOT/releases"
install -d -m 700 -o linger -g linger "$DATA" "$BACKUPS"

say "Node.js $NODE_VERSION"
case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "unsupported processor $(uname -m)" ;; esac
NODE="$ROOT/node-v$NODE_VERSION"
if [ ! -x "$NODE/bin/node" ]; then
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  F="node-v$NODE_VERSION-linux-$ARCH.tar.xz"
  curl -fsS --retry 3 -o "$TMP/$F" "https://nodejs.org/dist/v$NODE_VERSION/$F"
  curl -fsS --retry 3 -o "$TMP/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$TMP" && grep " $F\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "the Node.js download is damaged"
  mkdir "$NODE.part"; tar -xJf "$TMP/$F" -C "$NODE.part" --strip-components=1; mv "$NODE.part" "$NODE"
fi

say "Sandbox check"
sandbox() { runuser -u linger -- bwrap --unshare-user --unshare-pid --ro-bind / / --proc /proc --dev /dev true 2>/dev/null; }
if ! sandbox && [ -d /etc/apparmor.d ] && [ ! -e /etc/apparmor.d/bwrap ]; then
  # Ubuntu 23.10+ blocks unprivileged sandboxes unless a program is listed. Allow only bubblewrap.
  cp "$SRC/deploy/apparmor-bwrap" /etc/apparmor.d/bwrap
  apparmor_parser -r /etc/apparmor.d/bwrap
fi
sandbox || die "bubblewrap cannot create a sandbox on this server, and Linger will not run SSH without one (some container-based VPS plans block it)"

say "Linger $VERSION"
NEW="$ROOT/releases/$VERSION-$(date -u +%Y%m%d%H%M%S)"
mkdir "$NEW"; mkdir "$NEW/client"
cp -r "$SRC/server" "$SRC/deploy" "$NEW/"; cp -r "$SRC/client/dist" "$NEW/client/"; cp "$SRC/LICENSE" "$NEW/"
rm -rf "$NEW/server/node_modules" "$NEW/server/data"
(cd "$NEW/server" && PATH="$NODE/bin:$PATH" npm ci --omit=dev --no-audit --no-fund --loglevel=error)
ln -s "$NODE" "$NEW/node"

if [ ! -f "$ENV" ]; then
  (umask 077; cat > "$ENV" <<C
# Linger settings. KEEP A COPY OF THE MASTER KEY somewhere else: without it, saved SSH keys and sign-in secrets are lost.
KESTREL_ORIGIN=https://$DOMAIN
KESTREL_MASTER_KEY=$(openssl rand -base64 32)
KESTREL_DATA=$DATA
PORT=$PORT
C
  )
fi

# Settings added by later versions, for new and existing servers alike. The backup key locks the off-site copies.
add() { grep -q "^$1=" "$ENV" || printf '%s=%s\n' "$1" "$2" >> "$ENV"; }
[ -z "$(tail -c1 "$ENV")" ] || echo >> "$ENV"
add KESTREL_BACKUPS "$BACKUPS"
add KESTREL_BACKUP_KEY "$(openssl rand -base64 32)"
MEM=$(awk '/^MemTotal/ { print int($2 / 1024) }' /proc/meminfo); ROOM=$(( (MEM - 500) / 25 )); [ $ROOM -ge 10 ] || ROOM=10
add KESTREL_MAX_SESSIONS "$ROOM" # measured: about 11 MB for each session in Linger, plus ssh and its sandbox

HARDEN='NoNewPrivileges=no
PrivateTmp=yes
ProtectSystem=full
ProtectHome=yes'
# ProtectProc, ProtectKernelTunables and ProtectControlGroups are left out: they stop bubblewrap from mounting /proc.
cat > /etc/systemd/system/linger-sessions.service <<C
[Unit]
Description=Linger session host (restarting it ends open terminals)
After=network.target
[Service]
User=linger
WorkingDirectory=$ROOT/current/server
Environment=KESTREL_DATA=$DATA
ExecStart=$ROOT/current/node/bin/node src/ptyd.js
Restart=on-failure
RestartSec=2
$HARDEN
MemoryMax=70%
[Install]
WantedBy=multi-user.target
C
cat > /etc/systemd/system/linger.service <<C
[Unit]
Description=Linger web server
After=network.target linger-sessions.service
Wants=linger-sessions.service
[Service]
User=linger
WorkingDirectory=$ROOT/current/server
EnvironmentFile=$ENV
ExecStart=$ROOT/current/node/bin/node src/index.js
Restart=on-failure
RestartSec=3
$HARDEN
MemoryMax=45%
[Install]
WantedBy=multi-user.target
C
cat > /etc/systemd/system/linger-backup.service <<C
[Unit]
Description=Linger database backup
[Service]
Type=oneshot
User=linger
WorkingDirectory=$ROOT/current/server
EnvironmentFile=$ENV
TimeoutStartSec=1h
ExecStart=$ROOT/current/node/bin/node ../deploy/backup.mjs $DATA/kestrel.db $BACKUPS 14
Nice=10
PrivateTmp=yes
ProtectSystem=full
C
cat > /etc/systemd/system/linger-backup.timer <<C
[Unit]
Description=Daily Linger database backup
[Timer]
OnCalendar=*-*-* 02:30:00
RandomizedDelaySec=15m
Persistent=true
[Install]
WantedBy=timers.target
C
systemctl daemon-reload

say "Start"
if [ -n "$OLD" ]; then systemctl start linger-backup || die "the backup before upgrading failed, so nothing was changed"; fi
trap '' HUP # finish or roll back even if the connection drops
use "$NEW"
systemctl enable --quiet linger-sessions linger linger-backup.timer
systemctl start linger-sessions linger-backup.timer
systemctl restart linger
if healthy; then
  [ -z "$OLD" ] || ln -sfn "$OLD" "$ROOT/previous"
else
  journalctl -u linger -n 30 --no-pager || true
  [ -n "$OLD" ] || die "Linger did not start"
  use "$OLD"; systemctl restart linger; healthy || true
  die "the new version was not healthy, so the server went back to $OLD"
fi

if [ $PROXY = 1 ]; then
  say "HTTPS for $DOMAIN"
  if ! command -v caddy >/dev/null; then
    if ss -ltn '( sport = :80 or sport = :443 )' | grep LISTEN >/dev/null; then
      echo "Another web server already uses port 80 or 443, so Caddy was not installed."
      echo "Point it at 127.0.0.1:$PORT with WebSockets on, and have it overwrite X-Forwarded-For with the visitor's address."
      PROXY=0
    else apt-get install -y -qq caddy >/dev/null; fi
  fi
  if [ $PROXY = 1 ] && ! grep -qs "^$DOMAIN {" /etc/caddy/Caddyfile; then
    # The file that comes with the package only serves a welcome page on port 80.
    if grep -qs '^:80 {' /etc/caddy/Caddyfile; then mv /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-linger; fi
    printf '%s {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$PORT" >> /etc/caddy/Caddyfile
    systemctl enable --quiet caddy; systemctl reload-or-restart caddy
  fi
fi

say "Linger $VERSION is running"
if [ -z "$OLD" ]; then cat <<C
1. Point the DNS record of $DOMAIN at this server, and allow ports 80 and 443.
2. Get your one-time setup code:   sudo journalctl -u linger -n 50 --no-pager
3. Open https://$DOMAIN/admin/setup and create the first admin.
4. Copy KESTREL_MASTER_KEY and KESTREL_BACKUP_KEY from $ENV into a password manager.
5. The admin page lists what is left to set up.
C
fi
