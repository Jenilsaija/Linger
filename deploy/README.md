# Deploying Linger at linger.sparktac.in

Linger is a long-running Node server (WebSockets + terminals), so it needs a VPS or similar. It cannot run on
serverless hosts such as Vercel. Vercel can serve the website and app screens while the VPS keeps the API and terminals: see ../VERCEL.md.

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
