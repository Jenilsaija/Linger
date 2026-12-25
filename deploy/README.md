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
4. **Copy `KESTREL_MASTER_KEY` and `KESTREL_BACKUP_KEY` from `/etc/linger.env` into a password manager.** Without the master
   key, saved SSH keys and sign-in secrets cannot be read, even from a backup. The backup key opens off-site copies.
5. The admin page lists what is left to set up.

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

## Docker instead

With Docker and its compose plugin, from an unpacked release:

    ./deploy/docker/start.sh terminal.example.com

Settings are in `~/.linger-docker/linger.env`. Copy both keys from it. Run the same command from a newer release to update;
open terminals keep running, because the `sessions` container is replaced only with `--all`. On Ubuntu 23.10 or newer the
script may ask you to allow bubblewrap first. To let bubblewrap build a sandbox for each SSH connection, the `sessions`
container runs without Docker's own seccomp and AppArmor profiles, as an ordinary user. On a server used only for Linger, the
installer above is the simpler and stricter choice.

## Backups

The SQLite database is saved every night to `/var/lib/linger-backups`; each copy is checked and 14 are kept. If you set
`KESTREL_DATABASE_URL`, PostgreSQL is saved with `pg_dump` instead (install `postgresql-client`, same version or newer; the
Docker image does not have it).

### Off-site copies

A backup on the same disk does not survive losing the server. Any S3-compatible storage works (Amazon S3, Cloudflare R2,
Backblaze B2). Use a **different company** from the one hosting the server:

    KESTREL_BACKUP_S3_URL=https://ACCOUNT.r2.cloudflarestorage.com/linger-backups
    KESTREL_BACKUP_S3_REGION=auto          # for Amazon S3 the real region, such as eu-central-1
    KESTREL_BACKUP_S3_KEY_ID=...
    KESTREL_BACKUP_S3_SECRET=...

- Files are encrypted on this server with `KESTREL_BACKUP_KEY` before they leave.
- Give the storage key permission to **write only**, so someone who breaks into the server cannot delete old copies. Let the
  bucket delete files itself after, say, 30 days (a "lifecycle rule").
- Test it: `sudo systemctl start linger-backup && journalctl -u linger-backup -n 5`.

### Restore

Practise this once before you have customers.

1. For an off-site copy, open it first: `KESTREL_BACKUP_KEY=... node deploy/restore.mjs linger-….db.enc restored.db`
2. Install Linger on the new server. Put your old `KESTREL_MASTER_KEY` in `/etc/linger.env`.
3. `sudo systemctl stop linger`, move `kestrel.db`, `kestrel.db-wal` and `kestrel.db-shm` out of `/var/lib/linger`, copy the
   backup in as `kestrel.db` (owner `linger`, mode 600), and `sudo systemctl start linger`.

For PostgreSQL: `pg_restore --no-owner -d NEW_EMPTY_DATABASE restored.dump`.

## Watching the server

- `/status` is public: what works now, 90 days of history, and the problems you announce on the admin page.
- With email set up, Linger writes to `KESTREL_SUPPORT_EMAIL` when, for three minutes, the disk is 85% full, memory is short,
  the session host is down, sessions near the limit, or backups are too old. It also reports new errors.
- **A server that is off cannot send email.** Create a free check at a service such as healthchecks.io (period 5 minutes,
  grace 10) and set `KESTREL_HEARTBEAT_URL=https://hc-ping.com/...`.
- Errors in the server and in browsers are on the admin page, with email addresses, IP addresses and keys removed.

## How many people fit

    KESTREL_MAX_SESSIONS=140      # new sessions are refused above this; the installer picks a value from the memory
    KESTREL_MAX_ACCOUNTS=200      # no limit unless you set it
    KESTREL_MIN_FREE_MB=100       # new sessions are refused when less memory is free

Measure your own server before opening it to customers: `cd /opt/linger/current/server && ../node/bin/node load.mjs 100`
starts a separate throwaway copy, types in 100 terminals at once, and reports delay and memory. We measured about 11 MB for
each session in Linger; the ssh process and its sandbox come on top, so allow 25 MB.

### What Windows desktops may use

The admin page shows how much data desktops use: in total, for each hour and for each person. Decide from that. Until you set
a limit there is none, apart from the number of open sessions in each plan. Both settings also exist with `_PRO` and `_TEAM`:

    KESTREL_RDP_GB_FREE=5            # data in a calendar month; a new connection is refused above it, an open one is not cut
    KESTREL_RDP_DESKTOPS_FREE=1      # desktops open at once

## Changing the master key

Do this when someone who knew the key leaves, or when it may have leaked. Terminals keep running and nobody is signed out.

    sudo ./deploy/rotate-key.sh            # makes a backup, a new key, and writes every stored secret again
    sudo ./deploy/rotate-key.sh --finish   # some days later: forgets the old key

**Backups made before the change need the old key.** Keep it as long as you keep them. If the key leaked together with a copy
of the database, a new key is not enough: ask people to replace their SSH keys and authenticators.

By hand (Docker, or your own setup): put the present key in `KESTREL_MASTER_KEY_OLD` and a new one from
`openssl rand -base64 32` in `KESTREL_MASTER_KEY`, restart the web server, and run `node src/cli.js rotate-key` in `server/` with the
same settings. When `node src/cli.js check-key` reports nothing left, remove `KESTREL_MASTER_KEY_OLD` and restart.

## Settings

Settings are in `/etc/linger.env`; restart `linger` after a change. The `KESTREL_` names come from the project's first
working title. Changing `KESTREL_ORIGIN` to a new address means everyone must add their passkeys again. Users join by admin
invite only.

### Admins and passkeys

The admin area opens only for a sign-in with a passkey. A new admin is asked to add one first; add a second on another device.
If an admin loses all of them, run this in `/opt/linger/current/server` with the settings of `/etc/linger.env`:
`node src/cli.js reset-passkeys admin@example.com`. It removes the passkeys and signs that account out everywhere.
Passkeys need HTTPS and a domain name. On a test server without them, set `KESTREL_ADMIN_PASSKEY=off`.

### Email (recommended)

Without these, Linger still works, and admins copy invitation links by hand. Any SMTP service will do.

    KESTREL_SMTP_URL=smtps://user:password@smtp.example.com:465
    KESTREL_MAIL_FROM=Linger <linger@example.com>
    KESTREL_SUPPORT_EMAIL=you@example.com        # where contact requests go

Linger emails invitations, security changes, and reminders 14 and 3 days before a plan ends.

### Terms and refunds

`/terms` and `/refunds` are starting texts. **Have a lawyer check them** for your country before you take money. They say
"not in force yet" until you publish who you are:

    KESTREL_OPERATOR_NAME=Example Ltd
    KESTREL_OPERATOR_ADDRESS=1 Example Street, City, Country
    KESTREL_OPERATOR_LAW=England and Wales

To change the wording, edit `client/site-gen.mjs` and build the client.

### Selling plans by hand

On the admin page, set a person's plan, its last day and a note such as the invoice number. For a Team plan also set the
seats (at least 3). After the last day the plan stays for 7 more days, then the account returns to Free. Nothing is deleted.

### Phone notifications

These need accounts with Google and Apple, and phone apps built with your settings.

- **Android:** create a Firebase project with an app called `app.linger.terminal`. Put its `google-services.json` in the GitHub
  secret `GOOGLE_SERVICES_JSON`, and a service account key on the server: `KESTREL_FCM_FILE=/etc/linger-fcm.json`.
- **iPhone:** sign the app with the Push Notifications capability, create an APNs key, and set `KESTREL_APNS_KEY_FILE`,
  `KESTREL_APNS_KEY_ID` and `KESTREL_APNS_TEAM_ID`.

The key files must be readable by the `linger` user only.
