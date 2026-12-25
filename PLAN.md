# Linger: plan for a professional SaaS

Updated 22 December 2026. Sizes are relative: S, M, L. Items marked **(proposed)** need the owner's yes.

## 1. What we are building

**Linger keeps your terminal sessions running, so you can pick them up on any device.** Later, the same apps will open
Windows desktops over RDP too.

- **For individuals:** developers and admins who work on their own servers from a laptop, tablet and phone.
- **For teams:** small teams that need shared access to servers, with control over who can reach what.
- **Two ways to use it:** self-host free under AGPL-3.0, or pay for the hosted service.
- **Platforms:** web, Windows, macOS, Linux, Android, iOS.

People pay for the hosted version because we run it, back it up, secure it and support it.

## 2. Decisions

| Topic | Decision |
|---|---|
| License | AGPL-3.0-only |
| Customers | Individuals and teams |
| Payments | No payment provider for now; paid plans are requested through the contact form |
| Hosting | A separate VPS, not the development server and not Vercel; one always-on server serves the site, API and terminals |
| Distribution | Open source: every version is a GitHub release with apps for all platforms and a server package |
| Downtime | Fine for now: nobody is using the service yet |
| Local terminals | Desktop and mobile apps must open them, including PowerShell on the user's own PC |
| Order | Apps for every platform come before the paid launch |
| RDP | Added after the apps; the shared code is designed for it from the start |
| Desktop | Keep Electron **(proposed)** |
| Mobile | Capacitor, reusing the web interface **(proposed)** |

## 3. Where we stand

**Good already:** persistent sessions, passkeys and authenticator sign-in, encrypted SSH keys, sandboxed SSH, host-key
pinning, audit log, plan limits, data export, account deletion, contact form with admin inbox, published prices.

**Gaps found at the start** (sections 4 and 8 show what has been fixed since):


| Gap | Why it matters |
|---|---|
| The public address still points at Vercel, where the site is broken | Accepted for now; fixed by the move in phase 0 |
| The server has 1 GB of memory | Little room for customers, and one failure takes everything down |
| No backup process in the repo | A disk failure could lose every account and saved key |
| One master key with no rotation | If it is lost, every saved key and authenticator secret is unreadable |
| No email sending | Invites, recovery and notices are all manual |
| No account recovery | Losing your authenticator, with no passkey, locks you out |
| Plans have no end date | We cannot tell who has paid, or until when |
| "Team" is only bigger personal limits | It is priced per user, but has no members, roles or shared hosts |
| No monitoring in the repo | Customers find outages before we do |
| Privacy page omits the IP address stored at sign-in | The page must match what the code does |
| No terms of service; no address for security reports | Needed before taking money |

## 4. Plans and pricing

Prices are the ones already on the pricing page.

| | Free | Pro | Team |
|---|---|---|---|
| Price | $0 | $9 a month | $19 per user a month, from 3 users |
| Saved hosts | 3 | 20 | 100 each |
| Open sessions | 2 | 8 | 20 |
| Connectors to private networks | 1 | 5 | 20 |
| Support | Docs | Email | Priority email |
| Shared hosts, roles, team activity log | No | No | Yes |
| RDP desktops | Yes | Yes | Yes |

- RDP counts towards open sessions for now. Measure its traffic before deciding on separate limits or a price.
- Self-hosted Linger has no paid feature locks; hosted customers pay for the service **(proposed)**.

### Selling without a payment provider

1. The person sends the contact form.
2. We reply within one working day **(proposed)** and agree plan, seats, currency and period.
3. We send an invoice; they pay by bank transfer or another agreed method.
4. An admin sets the plan **and its end date**, with the invoice number as a note.
5. Linger emails a reminder 14 and 3 days before the end date.
6. After a 7-day grace period the account returns to Free. Nothing is deleted; they just cannot add more.

Add a payment provider when handling invoices by hand takes more effort than building it would.

## 5. How the service should run

```
 Web · Desktop · Mobile
          │ HTTPS and WebSocket
   nginx / Cloudflare
          │
     Web and API server ─── PostgreSQL ─── encrypted off-site backups
          │
     Session host (keeps terminals running)
          │ sandboxed SSH
   Customer servers · connectors to private networks
```

- **Start with one properly sized server**, plus a small separate staging server. Load-test to find how many sessions it
  holds, then cap accounts below that number.
- **PostgreSQL** for the hosted service. SQLite stays for self-hosting.
- **Releases** go to staging first, then production, from a tagged version in its own folder. Today the service runs from
  the same folder the code is edited in, so an edit can reach customers on the next restart.
- **Numbered database migrations** replace the current "try to add the column" approach.
- **More session servers** only when load tests or paying customers call for it.

### Service targets (proposed)

| Target | Value |
|---|---|
| Uptime | 99.5% a month at first |
| Data lost in a disaster | At most 24 hours at first, then 1 hour |
| Time to restore | Under 4 hours, proven by a practice restore |
| First reply | Free: best effort. Pro: 1 working day. Team: 4 working hours |

Restarting the session host or the server ends open terminals. Say so in the docs, and announce maintenance in advance.

## 6. Security, privacy and legal

Linger can reach customers' servers, so trust is the product.

- **Keys:** keep the master key backed up separately from the database; add key versions so it can be rotated.
- **Recovery:** one-time recovery codes at sign-up. Email alone must never bypass the authenticator.
- **Admins:** require a passkey; log every admin action. Admins get no screen for viewing customers' terminals.
- **Isolation:** keep local shells off for everyone on the hosted service. Review the SSH sandbox before open sign-up.
- **Abuse:** SSH services attract scanning and brute-force attacks. Limit connections per account and target, and have a
  quick way to suspend an account.
- **Outside review:** a penetration test before open sign-up. Fix serious findings first.
- **Incident plan:** who acts, how we revoke access, how and when we tell customers.
- **Legal:** terms, corrected privacy policy (IP address, backups, contact webhook), refund policy, data processing
  agreement for teams. Have a lawyer check them, and the tax rules for invoices.
- **Claims:** keep saying that hosted Linger is not end-to-end encrypted. Do not claim SOC 2 or similar without an audit.

## 7. Platforms and RDP

### One interface, four shells

| Platform | How it ships | Cloud sessions | Direct connections |
|---|---|---|---|
| Web | Browser, installable | Yes | No |
| Windows, macOS, Linux | Electron, signed installers | Yes | Local shells and SSH (works today) |
| Android | Capacitor, Google Play and a signed APK | Yes | Your PC's terminals; basic on-device shell; direct SSH later |
| iOS and iPadOS | Capacitor, App Store | Yes | Your PC's terminals; direct SSH later |

The shared code has three parts, so each platform and protocol plugs in without copying screens:

1. **Core:** accounts, hosts, settings, sync.
2. **Session types:** *terminal* (SSH, local shell) now, *desktop* (RDP) later. Each has its own view and input handling.
3. **Transports:** cloud WebSocket, desktop bridge, and later a native mobile connection.

### Local terminals

| Where you are | What you can open |
|---|---|
| Windows app | PowerShell, Command Prompt, WSL, Git Bash |
| macOS and Linux apps | zsh, bash and other installed shells |
| Android app | Your PC's terminals through **My computers**, plus Android's own basic shell |
| iPhone and iPad app | Your PC's terminals through **My computers**. iOS does not let apps start a system shell |

PowerShell on a phone means PowerShell **running on your PC**, shown on the phone. A fuller Linux environment on Android
(like Termux) is possible later, but Android limits which programs an app may run, so test it before promising it.

**My computers** lets the desktop app offer its local terminals to the same user's other devices:

- The PC connects out to Linger, so no router changes or open ports are needed. It must be on, awake and online.
- A small background part keeps terminals running after the window closes. Today closing the window ends them.
- It shares the connection work with the existing connector, and RDP can use it later.

**Security:** this is the most sensitive feature in the product, because it gives remote control of a personal computer.
Today `desktop/SECURITY.md` promises that the cloud can never start a local shell, so the design must be redone and reviewed.

- Off by default; turned on per computer, on that computer.
- Each phone is approved once on the PC by matching a code. The PC checks the phone's own key, so a stolen Linger password
  or a compromised Linger server is not enough to open a shell.
- Terminal contents are encrypted between phone and PC, so our server only relays them.
- The PC shows when a device is connected, keeps a log, and can cut everyone off with one click.
- Shells run as the normal user, never as administrator by default. Phones require biometric unlock.

### Preparing for RDP now
- Give every saved host a **protocol** field (`ssh` today). The current table and API assume SSH.
- Keep session messages versioned, with room for binary data. Today they are JSON text, which is too slow for video.
- Let the connector allow approved ports per host. It permits only port 22 unless started with `--ports`.

### How RDP could work
| | A. RDP client in the app (IronRDP) | B. RDP client on the server (Apache Guacamole's `guacd`) |
|---|---|---|
| Server work | Mostly passes traffic through | Runs every desktop session, so it needs far more CPU and memory |
| Windows password | Can stay on the user's device | Reaches our server |
| Same code on all platforms | Yes, as WebAssembly | Yes, as a browser client |
| Main risk | Younger project; speed on phones is unproven | Cost per user; larger target for attackers |

**Recommendation (proposed):** build a small test of A first, and fall back to B if it is too slow or misses needed
features. Check both projects' current state and licenses at that point.

- Windows keeps a disconnected desktop session open itself, so "pick up where you left off" mostly comes for free.
- **Security:** never ask users to open port 3389 to the internet; reach private machines through the connector. Require
  Network Level Authentication, pin server certificates, and keep clipboard and file sharing off until the user allows it.
- **Phones:** touch-as-mouse, pinch to zoom, on-screen keyboard with Windows keys.

## 8. Roadmap

### Phase 0: Move to the VPS (S), now
- [x] Server package and one-command installer for any Ubuntu or Debian VPS, tested by CI.
- [ ] Choose the new VPS and run the installer on it. Bring over the old database and master key only if the data is wanted.
- [ ] Point `linger.sparktac.in` at the new server; remove the `api.linger` record. Leave any Vercel database untouched until then.
- [ ] Test sign-in, a terminal, and resume from a phone. Then disconnect Vercel.

**Done when:** everything works on the public address with no Vercel involved.

### Phase 1: Foundation (M)
- [x] AGPL-3.0 license, pattern search of git history for secrets, Vercel code removed.
- [x] Tests, client build and app builds on every push; a tag publishes a release.
- [x] End-to-end test in a real browser: sign-up, connect, detach, update the server, resume on another device.
- [x] Daily checked backups on the server, and a practice restore.
- [x] Encrypted off-site copies; uptime, disk, memory and backup alerts. Still to do: choose the storage and the outside monitor.
- [x] Release folders separate from the code being edited, with one-command rollback.
- [x] CONTRIBUTING and SECURITY.
- [x] Docker Compose for self-hosting.
- [ ] Code of conduct and contributor agreement.
- [ ] Register early: Apple and Google developer accounts, Windows code signing.

**Done when:** we can restore the service from a backup, and a stranger can self-host from the README.

### Phase 2: Shared core for all apps (M)
- [x] `client/src/main.js` split into parts (`client/src/app`, `client/src/core`); every app shares one connection and one message format (`desktop/src/link.mjs`, `wire.mjs`).
- [x] Sign-in per device that can be revoked, with tokens in the system keystore.
- [x] Versioned API (`/api/v1`).
- [x] Protocol field on hosts.
- [x] Versioned session messages, with binary terminal data.
- [x] Session list that holds cloud sessions, local shells and shells on **My computers**.

**Done when:** web and desktop use the same terminal code against the same API.

### Phase 3: Desktop app (L)
- [ ] Supported Electron version; cloud and local sessions in one window. Review `desktop/SECURITY.md` first, because
      this changes its two-window design.
- [x] Cloud sessions in the same window as local terminals; background mode with a tray icon.
- [x] **My computers**, first version: approval by code, end-to-end encryption, log, off switch. Outside review still needed.
- [x] Local shells tested on each system by CI: PowerShell, Command Prompt, Git Bash, zsh, bash. WSL still needs a real PC.
- [x] Update check; the Windows installer and AppImage update themselves.
- [x] Code for signed installers and signed updates. Still to do: buy the certificates and add the secrets (`desktop/README.md`).

**Done when:** installers install without warnings and update themselves on all three systems, and one PC can open a
terminal on another through My computers.

### Phase 4: Mobile apps (L)
- [ ] Android first, then iOS from the same code; phone and tablet layouts.
- [x] Code written, needs testing on real phones: My computers, basic Android shell, key row, reconnect, biometric unlock.
- [x] Direct SSH from the phone; account deletion inside the app; passkey sign-in; signed App Store build (needs an Apple account).
- [ ] Push alerts: code written, needs Firebase and Apple accounts.
- [ ] Check store rules on mentioning paid plans, and AGPL terms for App Store distribution, before submitting.

**Done when:** both store apps are approved, and a phone can start PowerShell on a Windows PC, disconnect and resume it.

### Phase 5: Paid launch (M), invite-only
- [x] Numbered migrations for SQLite and PostgreSQL; load test; limits on accounts and sessions.
- [ ] Larger server, staging server, PostgreSQL.
- [x] Email sending (needs an SMTP service) and recovery codes.
- [x] Error tracking, status page with announcements, usage numbers (section 9).
- [x] Admins need a passkey; the master key can be changed (`deploy/rotate-key.sh`).
- [x] Plan end dates, invoice notes, reminders, grace period, automatic return to Free.
- [x] Turn a contact request into an invite with one click.
- [x] First-run guide for people, setup checklist for admins.
- [x] Draft terms and refund policy, corrected privacy page, `security.txt`.
- [ ] A lawyer checks the terms and refund policy; publish the operator's name, address and law.

**Done when:** 10 outside users are active weekly and at least 3 pay **(proposed)**.

### Phase 6: RDP (L)
- [x] Option A built for web, desktop and mobile (IronRDP). Still to try on a mid-range Android phone.
- [x] Resizing and text clipboard.
- [x] Sound. File transfer later.
- [x] Traffic is measured and shown to admins; limits can be set. Still to do: choose the limits and the price from real numbers.
- [ ] Security review of the new connection path.

**Done when:** a user can open a Windows PC on a private network from every Linger app.

### Phase 7: Real Team plan (L)
- [x] Teams, member invites, and owner, admin and member roles.
- [x] Shared hosts (SSH and RDP) and snippets. Members use a shared SSH host without seeing its key; for RDP each person
      types a Windows password.
- [x] Removing a member ends their sessions and access at once.
- [x] Team activity log with export; required passkeys.
- [ ] Single sign-on when asked for.

**Done when:** 3 teams use it **(proposed)**, and an access-control test shows no data crossing between teams.

### Phase 8: Open sign-up and growth (L)
- [ ] Penetration test done and serious findings fixed; abuse controls in place; email verification on.
- [ ] Open sign-up for Free; payment provider if invoicing by hand has become a burden.
- [ ] More session servers and higher uptime targets.

**Done when:** someone can find, try, buy and cancel Linger without talking to us.

**Order:** 0 to 8 as listed. Phases 3 and 4 can overlap once phase 2 is done.

## 9. What to measure

| Question | Measure |
|---|---|
| Do people get value? | New users who resume a session from a second device in their first week |
| Do they stay? | Users active each week; still active after 4 weeks |
| Does it earn? | Paying accounts, monthly revenue, cancellations and reasons |
| Is it reliable? | Uptime, failed connections, reconnect time |
| Is support working? | Time to first reply; most common questions |

Count these on our own server, without terminal contents or third-party trackers, and describe them on the privacy page.

## 10. Main risks

| Risk | Response |
|---|---|
| A breach exposes customers' SSH keys | Section 6; encourage a separate key for Linger that customers can revoke |
| Someone gets into a user's PC through My computers | Off by default, approval on the PC, encryption between devices, outside review before release |
| One server fails | Backups, practice restore, status page |
| Too many platforms for a small team | One shared core; Android before iOS; RDP only after the apps |
| Building apps before paying customers proves costly | Give early builds to a few real users from phase 3 onward |
| RDP traffic costs more than plans earn | Measure before pricing; prefer option A |
| App stores reject the apps | Native features in the first version; web app as the fallback |
| Someone hosts a copy | AGPL-3.0, plus better service, support and brand |
| The name is already taken | Check trademarks and app stores before spending on branding |

## 11. Costs to budget

Larger server and staging server, backup storage, email sending, monitoring, Apple developer membership (yearly), Google
Play account (one-time), Windows code signing, macOS build machine, legal review, penetration test. Get current quotes
before committing.

## 12. Needed from the owner

1. Which country is the business registered in? This decides tax, invoices and, later, the payment provider.
2. Who answers support and outages, and in which hours?
3. What monthly budget is available for servers and tools?
4. Is the name "Linger" clear to use?
