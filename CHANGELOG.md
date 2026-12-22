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
- Upgrading: run the installer again. The database is extended automatically.

## 0.2.0 (preview)

- **Desktop app** for Windows, macOS and Linux: local terminals, direct SSH and cloud sessions in one window. Terminals
  keep running after the window closes.
- **Android and iOS apps:** cloud sessions and your computers' terminals, with biometric unlock. Android also has a basic
  shell on the phone.
- **My computers:** open your PC's terminals from another device, encrypted between the two, with approval on the PC.
- **Server:** app sign-in with a list of signed-in apps, one-command install and upgrade with rollback, daily backups.
- Fixed: terminals in the earlier desktop app stayed blank.
- Licensed under AGPL-3.0-only. Vercel hosting support was removed.
