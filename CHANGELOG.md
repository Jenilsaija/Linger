# Changelog

## 0.3.0 (preview)

- **Windows desktops (RDP)** on the website, in the desktop app (also straight to your own network) and in the phone apps.
- **Teams:** invitations, owner, admin and member roles, shared servers and snippets, activity log with CSV export, and an
  option to require passkeys. Removing someone ends their sessions on shared servers at once.
- **Recovery codes** for a lost authenticator.
- **Plans have an end date**, email reminders, 7 days of grace, and a return to Free that deletes nothing.
- **Email** for invitations, reminders and security changes (needs an SMTP service).
- **Phone apps:** SSH straight from the phone, account deletion, and notifications (need Firebase and Apple accounts).
- **Desktop app:** looks for updates. The Windows installer and the AppImage can install them.
- **Running a service:** encrypted off-site backups with a tested restore, email alerts, error tracking and a public status
  page, limits on accounts and sessions, a load test, and draft terms and refund pages.
- **First-steps guide** for new people, and a setup checklist for admins.
- **Docker Compose** as another way to run a server.
- Every version is now tested with a real browser from sign-up to picking up a running session on another device.
- Upgrading: run the installer again. Database changes are numbered and applied automatically.

## 0.2.0 (not published)

Its release build did not pass, so everything below first appears in 0.3.0.

- **Desktop app** for Windows, macOS and Linux: local terminals, direct SSH and cloud sessions in one window. Terminals
  keep running after the window closes.
- **Android and iOS apps:** cloud sessions and your computers' terminals, with biometric unlock. Android also has a basic
  shell on the phone.
- **My computers:** open your PC's terminals from another device, encrypted between the two, with approval on the PC.
- **Server:** app sign-in with a list of signed-in apps, one-command install and upgrade with rollback, daily backups.
- Fixed: terminals in the earlier desktop app stayed blank.
- Licensed under AGPL-3.0-only. Vercel hosting support was removed.
