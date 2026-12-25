#!/usr/bin/env bash
# Replaces the master key of a server set up by install.sh. Open terminals keep running and nobody is signed out.
#   sudo ./deploy/rotate-key.sh            makes a new key and writes every stored secret again with it
#   sudo ./deploy/rotate-key.sh --finish   later: forgets the old key, after checking that nothing needs it
# Backups made before the change can only be read with the OLD key, so keep that key as long as you keep those backups.
set -euo pipefail
ENV=/etc/linger.env; ROOT=/opt/linger
die() { echo "error: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run this with sudo"
[ -f "$ENV" ] && [ -d "$ROOT/current" ] || die "this server was not set up by install.sh; see deploy/README.md for the steps by hand"
PORT=$(sed -n 's/^PORT=//p' "$ENV" | tail -1); PORT=${PORT:-4100}
cli() { systemd-run --quiet --pipe --wait --collect --uid=linger -p EnvironmentFile="$ENV" -p WorkingDirectory="$ROOT/current/server" "$ROOT/current/node/bin/node" src/cli.js "$@"; }
healthy() { for _ in $(seq 30); do [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/healthz")" = 200 ] && return 0; sleep 1; done; return 1; }
# Writes the settings file in one step, so a power cut cannot leave half of it. Reads the new contents from standard input.
replace() { local t; t=$(mktemp "$ENV.XXXXXX"); chmod --reference="$ENV" "$t"; chown --reference="$ENV" "$t"; cat > "$t"; mv "$t" "$ENV"; }
grep -q rotate-key "$ROOT/current/server/src/cli.js" || die "update Linger first"

if [ "${1:-}" = --finish ]; then
  grep -q '^KESTREL_MASTER_KEY_OLD=.' "$ENV" || die "there is no old key to forget"
  cli check-key || die "some secrets still need the old key, so it was kept"
  grep -v '^KESTREL_MASTER_KEY_OLD=' "$ENV" | replace
  systemctl restart linger; healthy || die "Linger did not start; see: journalctl -u linger -n 50"
  echo "Done. The old key is no longer on this server."; exit 0
fi
[ -z "${1:-}" ] || die "unknown option $1"
if grep -q '^KESTREL_MASTER_KEY_OLD=.' "$ENV"; then
  echo "A change is already under way; continuing it."
else
  OLD=$(sed -n 's/^KESTREL_MASTER_KEY=//p' "$ENV" | tail -1); [ -n "$OLD" ] || die "there is no KESTREL_MASTER_KEY in $ENV"
  echo "Making a backup first."; systemctl start linger-backup || die "the backup failed, so nothing was changed"
  BEFORE=$(cat "$ENV")
  { grep -v '^KESTREL_MASTER_KEY=' "$ENV"; echo "KESTREL_MASTER_KEY=$(openssl rand -base64 32)"; echo "KESTREL_MASTER_KEY_OLD=$OLD"; } | replace
  systemctl restart linger
  healthy || { printf '%s\n' "$BEFORE" | replace; systemctl restart linger; die "Linger did not start with the new key, so the old settings were put back"; }
fi
cli rotate-key || die "not everything could be written again. Both keys are still in $ENV and Linger keeps working. Run this again."
cat <<C
Every secret now uses the new key.
1. Copy the new KESTREL_MASTER_KEY from $ENV into your password manager. Keep the old one there too, marked for backups made until today.
2. Check that you can sign in and open a saved server.
3. Then run: sudo $0 --finish
C
