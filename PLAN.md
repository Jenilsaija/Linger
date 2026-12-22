# Linger plan: open-source SaaS with web, desktop and mobile apps

Status: draft, December 2026. Sizes are relative: S (small), M (medium), L (large).

## Goal

One open-source product with two ways to use it: self-host it free, or pay for the hosted version.
Apps for web, Windows, macOS, Linux, Android and iOS.

## Where we are

| Area | Today | Gap |
|---|---|---|
| Web | Persistent sessions, TOTP and passkeys, SSH vault, share links, snippets, admin, PWA | `client/src/main.js` is one large file |
| Desktop | Electron app 0.1.0: local shells and direct SSH; cloud opens in a separate window | No shared sessions view, signing or auto-update; Electron 33 is out of support |
| Mobile | PWA with a phone layout | No store apps, no push notifications |
| SaaS | Invite-only; Free, Pro and Team plans | No billing, no open signup, no teams |
| Operations | One VPS; SQLite or PostgreSQL; database tests in CI | No monitoring, restore drill or multi-server support |
| Open source | Repo on GitHub | AGPL-3.0 added; contributor docs missing |

## Decisions (recommended)

1. **License: AGPL-3.0 (decided).** Anyone can self-host; anyone offering a modified hosted version must share their
   changes. Check that App Store distribution is covered: if outside contributors join, ask them to sign a contributor
   agreement that allows it.
2. **Hosting: VPS with containers, not Vercel.** Sessions need a long-running process.
3. **Desktop: keep Electron.** It works and its security design is written down.
4. **Mobile: Capacitor.** It reuses the existing web UI for Android and iOS. A React Native or Flutter app would mean
   building the UI again.
5. **No payment provider for now (decided).** People ask for a paid plan through the existing contact form, and an
   admin sets the plan by hand. Payment is arranged directly.
6. **Customers (decided): both individuals and teams.**

## Phases

### 1. Open-source foundation (S)
- Add CONTRIBUTING, SECURITY, code of conduct and issue templates.
- ~~Scan the git history for secrets.~~ Done (pattern search; no real secrets found).
- ~~Remove Vercel files and references.~~ Done.
- Docker Compose for one-command self-hosting.
- CI: run all server and desktop tests and build the client on every push.

**Done when:** a new person can self-host from the README on a clean machine.

### 2. Shared core (M)
- Split `main.js` into modules and finish the transport interface (`client/src/transport.js`), adding a cloud transport.
- Versioned API (`/api/v1`).
- Sign-in for apps: revocable per-device tokens kept in the OS keystore. Today's sign-in relies on same-origin cookies,
  which packaged apps cannot use safely. Keep the Origin checks for browsers.
- End-to-end tests for sign-in, connect, detach and resume.

**Done when:** web and desktop run the same terminal UI against the same API.

### 3. Desktop release (M)
- Upgrade Electron to a supported version.
- Cloud sessions and local shells side by side in one window. This changes the current two-window isolation, so
  update `desktop/SECURITY.md` and review it first.
- Sign and notarize builds; signed auto-update (today's design deliberately has none).
- Publish installers for Windows, macOS and Linux from CI.

**Done when:** signed installers download and update on all three systems.

### 4. Mobile apps (L)
- Capacitor app for Android and iOS using cloud sessions.
- Terminal keyboard row, gestures, safe areas, reconnect after backgrounding.
- Push notifications for "finished" and "session ended"; biometric unlock; passkeys.
- Store listings, privacy forms, in-app account deletion.
- Later: direct SSH from the phone without the server (needs a native plugin).

**Done when:** both apps are approved in their stores. Apple can reject apps that only wrap a website, so push,
biometrics and native keyboard handling are part of the first release.

### 5. SaaS launch (L)
- Contact form for Pro and Team requests; admin inbox to invite the person and set the plan (both mostly exist).
- Plan limits enforced by the server; a record of who is on which plan and until when.
- Email for invites and account recovery.
- PostgreSQL only for the hosted service; tested backups and restore.
- Monitoring, error tracking, status page, terms, privacy policy.
- Stronger isolation between customers (container or VM per account) and an outside security review before open signup.
- Later: open signup and online payments.

**Done when:** a person or team can ask through the form, get access and use it, with backups and monitoring in place.

### 6. Teams and scale (L)
- Organizations, roles, shared hosts and snippets, audit export, SSO.
- Several session servers, with each session routed to the one that owns it.

## Order

1 → 2 → 3 → 4, with phase 5 starting after phase 2. Phase 6 follows phase 5, because teams are a target from the start.

## Costs and lead items

- Apple Developer Program (yearly fee) and Google Play account (one-time fee). New personal Play accounts must run a
  closed test before public release, so register early.
- Windows code-signing certificate or signing service.
- A Mac or macOS CI runner for Apple builds.
- Servers, email sending, security review.

## Open questions

1. Is the name "Linger" free to use in both app stores and as a trademark?
