#!/usr/bin/env bash
# Build a commit into its own folder, switch the web service to it, and switch back if it is not healthy.
#   deploy/release.sh <commit>     build and switch
#   deploy/release.sh --rollback   go back to the previous release
# Only the web service restarts. The session host keeps running, so open terminals survive.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="${LINGER_RELEASES:-$HOME/linger-releases}"
PORT="${PORT:-4100}"
export PATH="$HOME/.local/node22/bin:$PATH"
mkdir -p "$ROOT"
exec 9>"$ROOT/.lock"; flock -n 9 || { echo "another release is running"; exit 1; }
OLD="$(readlink "$ROOT/current" || true)"
if [ "${1:-}" = --rollback ]; then
  NEW="$(readlink "$ROOT/previous" || true)"; [ -d "$NEW" ] || { echo "no previous release"; exit 1; }
else
  SHA="$(git -C "$REPO" rev-parse --short=7 --verify "${1:?usage: release.sh <commit>|--rollback}^{commit}")"
  NEW="$ROOT/$SHA"
  if [ ! -e "$NEW/.ready" ]; then
    [ "$NEW" != "$OLD" ] || { echo "$SHA is live but not marked ready; refusing to rebuild it in place"; exit 1; }
    rm -rf "$NEW"; mkdir "$NEW"; git -C "$REPO" archive "$SHA" | tar x -C "$NEW"
    (cd "$NEW/server" && nice npm ci --omit=dev --no-audit --no-fund)
    (cd "$NEW/client" && nice npm ci --no-audit --no-fund && nice npm run build && rm -rf node_modules)
    touch "$NEW/.ready"
  fi
fi
[ "$NEW" != "$OLD" ] || { echo "already live: $NEW"; exit 0; }

# Reading the whole system log here once used enough memory to fail the check, so ask the service directly.
healthy() {
  local end=$((SECONDS + 100))
  while [ $SECONDS -lt $end ]; do
    sleep 2
    [ "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "localhost:$PORT/healthz")" = 200 ] &&
      [ "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "localhost:$PORT/api/me")" = 401 ] &&
      ss -x state connected | grep ptyd.sock >/dev/null && return 0
  done
  return 1
}
use() { ln -sfn "$1" "$ROOT/.next" && mv -T "$ROOT/.next" "$ROOT/current"; }

for unit in kestrel kestrel-ptyd; do
  sudo install -d "/etc/systemd/system/$unit.service.d"
  printf '[Service]\nWorkingDirectory=%s/current/server\n' "$ROOT" | sudo tee "/etc/systemd/system/$unit.service.d/release.conf" >/dev/null
done
sudo systemctl daemon-reload
trap '' HUP # finish or roll back even if this terminal goes away, which it may if it runs inside Linger
use "$NEW"; sudo systemctl restart kestrel
if healthy; then
  [ -z "$OLD" ] || ln -sfn "$OLD" "$ROOT/previous"
  echo "live: $NEW"
else
  [ -n "$OLD" ] || { echo "not healthy, and there is no earlier release to return to"; exit 1; }
  use "$OLD"; sudo systemctl restart kestrel
  healthy && echo "NOT healthy, returned to $OLD" || echo "NOT healthy, and $OLD is not healthy either: check journalctl -u kestrel -n 50"
  exit 1
fi
