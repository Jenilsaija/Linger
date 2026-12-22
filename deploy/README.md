# Run your own Linger server

You need a server with Ubuntu 22.04+ or Debian 12+ (x64 or arm64), at least 1 GB of memory, and a domain name.
Linger keeps terminals running, so it cannot run on serverless hosts.

## Install

1. Point the domain's DNS record at the server. Allow ports 80 and 443.
2. Download `linger-server-<version>.tar.gz` from the releases page and copy it to the server. Then:

        tar -xzf linger-server-*.tar.gz && cd linger-server-*/
        sudo ./deploy/install.sh terminal.example.com

3. Get the one-time code with `sudo journalctl -u linger -n 50 --no-pager`, and open
   `https://terminal.example.com/admin/setup` to create the first admin.
4. **Copy `KESTREL_MASTER_KEY` from `/etc/linger.env` into a password manager.** Without it, saved SSH keys and sign-in
   secrets cannot be read, even from a backup.

The installer sets up Node.js, the SSH sandbox, two services, daily backups, and HTTPS through Caddy. If another web server
already uses ports 80 and 443, or you pass `--no-proxy`, it leaves HTTPS to you: proxy to `127.0.0.1:4100` with WebSockets
on, and **overwrite** `X-Forwarded-For` with the visitor's address, because sign-in limits rely on it.

From a git checkout, build the site first: `cd client && npm ci && npm run build`.

## Upgrade and roll back

Unpack the new release and run the same install command. It backs up the database, switches, and returns to the old version
by itself if the new one is not healthy. To go back later: `sudo ./deploy/install.sh --rollback`.

| Service | What it does | Restarting it |
|---|---|---|
| `linger` | Website, API and connections | Safe: open terminals keep running |
| `linger-sessions` | Owns the terminals | **Ends every open terminal** |

An upgrade restarts only `linger`. Changes to the session host apply after `sudo systemctl restart linger-sessions` or a reboot.

## Backups

The SQLite database is saved every night to `/var/lib/linger-backups`; each copy is checked and 14 are kept. They are on the
same disk as the database, so also copy them, encrypted, to another machine.

To restore: stop `linger`, move `kestrel.db`, `kestrel.db-wal` and `kestrel.db-shm` out of `/var/lib/linger`, copy a backup in
as `kestrel.db` (owned by `linger`), and start `linger`.

## Settings

Settings are in `/etc/linger.env`; restart `linger` after a change. The `KESTREL_` names come from the project's first
working title. Changing `KESTREL_ORIGIN` to a new address means everyone must add their passkeys again. Users join by admin
invite only.

### Email (recommended)

Without these, Linger still works, and admins copy invitation links by hand. Any SMTP service will do.

    KESTREL_SMTP_URL=smtps://user:password@smtp.example.com:465
    KESTREL_MAIL_FROM=Linger <linger@example.com>
    KESTREL_SUPPORT_EMAIL=you@example.com        # where contact requests go

Linger emails invitations, security changes, and reminders 14 and 3 days before a plan ends.

### Selling plans by hand

On the admin page, set a person's plan, its last day and a note such as the invoice number. For a Team plan also set the
seats (at least 3). After the last day the plan stays for 7 more days, then the account returns to Free. Nothing is deleted.

### Phone notifications

These need accounts with Google and Apple, and phone apps built with your settings.

- **Android:** create a Firebase project with an app called `in.sparktac.linger`. Put its `google-services.json` in the GitHub
  secret `GOOGLE_SERVICES_JSON`, and a service account key on the server: `KESTREL_FCM_FILE=/etc/linger-fcm.json`.
- **iPhone:** sign the app with the Push Notifications capability, create an APNs key, and set `KESTREL_APNS_KEY_FILE`,
  `KESTREL_APNS_KEY_ID` and `KESTREL_APNS_TEAM_ID`.

The key files must be readable by the `linger` user only.
