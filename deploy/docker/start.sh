#!/usr/bin/env bash
# Starts or updates Linger with Docker Compose. Run it from an unpacked linger-server release:
#   ./deploy/docker/start.sh terminal.example.com                 start, or update the web server (open terminals keep running)
#   ./deploy/docker/start.sh terminal.example.com --all           also replace the session host (ends open terminals)
set -euo pipefail
die() { echo "error: $*" >&2; exit 1; }
DOMAIN="${1:-}"; [[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || die "usage: $0 terminal.example.com [--all]"
HERE="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$HERE/../.." && pwd)"
STATE="${LINGER_HOME:-$HOME/.linger-docker}" # settings live outside the release folder, so the next release finds them
docker compose version >/dev/null 2>&1 || die "Docker with the compose plugin is required"
[ -f "$SRC/client/dist/app.html" ] || die "client/dist is missing. Use a linger-server release, or build it: cd client && npm ci && npm run build"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$SRC/server/package.json")"; [ -n "$VERSION" ] || die "cannot read the version"
mkdir -p "$STATE"; chmod 700 "$STATE"
if [ ! -f "$STATE/linger.env" ]; then
  if docker volume inspect linger_data >/dev/null 2>&1; then die "Linger data exists, but $STATE/linger.env with its master key does not. Put that file back first."; fi
  (umask 077; cat > "$STATE/linger.env" <<C
# KEEP A COPY OF BOTH KEYS somewhere else: without the master key, saved SSH keys and sign-in secrets are lost.
KESTREL_ORIGIN=https://$DOMAIN
KESTREL_MASTER_KEY=$(openssl rand -base64 32)
KESTREL_BACKUP_KEY=$(openssl rand -base64 32)
C
  )
fi
grep -qx "KESTREL_ORIGIN=https://$DOMAIN" "$STATE/linger.env" || die "this server is set up for a different address; see $STATE/linger.env"
cp "$HERE/compose.yml" "$STATE/compose.yml"
docker build -q -t "linger:$VERSION" -f "$HERE/Dockerfile" "$SRC" >/dev/null
SESSIONS="$(sed -n 's/^LINGER_SESSIONS_VERSION=//p' "$STATE/.env" 2>/dev/null || true)"
if [ -z "$SESSIONS" ] || [ "${2:-}" = --all ] || ! docker image inspect "linger:$SESSIONS" >/dev/null 2>&1; then SESSIONS="$VERSION"; fi
printf 'LINGER_VERSION=%s\nLINGER_SESSIONS_VERSION=%s\nLINGER_DOMAIN=%s\nLINGER_HTTP=%s\nLINGER_HTTPS=%s\n' "$VERSION" "$SESSIONS" "$DOMAIN" "${LINGER_HTTP:-80}" "${LINGER_HTTPS:-443}" > "$STATE/.env"
cd "$STATE"
docker compose run --rm --no-deps -T sessions bwrap --unshare-user --unshare-pid --ro-bind / / --proc /proc --dev /dev true 2>/dev/null ||
  die "sandboxes cannot be created. On Ubuntu 23.10 or newer run: sudo cp $HERE/../apparmor-bwrap /etc/apparmor.d/bwrap && sudo apparmor_parser -r /etc/apparmor.d/bwrap"
docker compose up -d --remove-orphans
for _ in $(seq 60); do
  if docker compose exec -T web node -e "fetch('http://127.0.0.1:4100/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then
    echo "Linger $VERSION is running. Settings: $STATE/linger.env"
    echo "First time: open https://$DOMAIN/admin/setup with the code from:  cd $STATE && docker compose logs web | grep 'setup code'"; exit 0; fi
  sleep 1
done
docker compose logs --tail 40; die "Linger did not become healthy"
