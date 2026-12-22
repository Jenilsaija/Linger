# Deploying Linger at linger.sparktac.in

Linger is a long-running Node server (WebSockets + terminals), so it needs a VPS or similar. It cannot run on
serverless hosts.

1. DNS: point `linger.sparktac.in` at this server's public IP (Cloudflare proxied is fine: SSL mode "Full (strict)", WebSockets on).
2. TLS: a Cloudflare Origin CA cert + key at /etc/ssl/kestrel/origin.pem / origin.key (root-owned, key chmod 600), or use certbot for the host name.
3. Build the client: `cd client && npm ci && npx vite build`.
4. Run `./install.sh` (installs bubblewrap, secrets, two systemd units, nginx vhost).
5. Set `KESTREL_ORIGIN=https://linger.sparktac.in` in /etc/kestrel.env (the origin must match exactly: it is checked on every request).
6. Create the admin with the CLI, scan the secret in an authenticator app, sign in, then add a passkey.
7. Restrict the origin to Cloudflare IPs only (firewall) so clients cannot spoof the forwarded address.

Two services run: `kestrel-ptyd` (owns the terminals) and `kestrel` (the web server). Deploying new code means
restarting only `kestrel`; open sessions keep running. Restarting `kestrel-ptyd` or rebooting ends them.
(The `kestrel*` unit, env var and file names are internal and kept so existing installs keep working.)
Open signup stays off: users join only by admin invite.

## Releases

`deploy/release.sh <commit>` builds that commit in `~/linger-releases/<commit>`, switches the web service to it, and
switches back by itself if it is not healthy. `deploy/release.sh --rollback` returns to the previous release. The code
being edited is never the code being served. Open terminals keep running through both.

## Backups

    sudo install -m 644 deploy/linger-backup.service deploy/linger-backup.timer /etc/systemd/system/
    sudo systemctl daemon-reload && sudo systemctl enable --now linger-backup.timer

This saves the SQLite database daily to `/var/lib/linger-backups`, checks each copy and keeps 14. Two things it does not do:

- **Off-site copies.** These files are on the same disk as the database, so also copy them, encrypted, to another machine.
- **The master key.** Keep `KESTREL_MASTER_KEY` from `/etc/kestrel.env` in a password manager. Without it, saved SSH keys
  and authenticator secrets in a backup cannot be read.

To restore: stop `kestrel`, move `kestrel.db`, `kestrel.db-wal` and `kestrel.db-shm` out of the data folder, copy the
backup in as `kestrel.db`, and start `kestrel`.
