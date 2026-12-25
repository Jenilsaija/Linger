# Changelog

## 0.4.2 (preview)

The same as 0.4.1, which was never published as a download because one of our own tests was wrong.

## 0.4.1

- **No built-in server address.** The phone app asks for your own Linger address and remembers it.
- **Phone app:** forms are readable and easy to tap, the iPhone keyboard no longer covers the terminal or a form, swiping scrolls in programs
  such as vim, less and tmux, a new Appearance screen (theme, font, text size), and a red button for deleting an account.
- **Desktop app:** tabs and menus stay visible in a narrow window, Escape closes menus, forms are tidy, and closing the tab of a cloud session or
  of another computer asks whether to leave it running. Before, it ended the session.
- **Website:** theme previews are back in Appearance and Escape closes it, terminal letters are no longer squeezed on phones, the SSH menu stays on
  the screen, and the numbers on the admin page are visible on a phone.
- **Phones treat this as a new app**, because its internal ID changed. Remove the old Linger first and sign in again. Servers saved on the phone
  itself, and its SSH key, stay in the old app. The desktop app updates as usual.
- Light themes have white cards instead of grey ones, and a failed sign-in says what is wrong.

## 0.4.0 (preview)

- **Admins need a passkey.** After this update an admin signs in as before, and the admin page asks for a passkey. If you have none yet, it
  lets you add one there. `node src/cli.js reset-passkeys <email>` helps when all are lost.
- **Phone apps: sign in with a passkey.**
- **Sound from Windows desktops**, with a button to turn it off.
- **One list of sessions** in the desktop and phone apps: open here, in the cloud, and on your computers.
- **Changing the master key** without downtime: `deploy/rotate-key.sh`.
- **Usage on the admin page:** people active each week, how many stay, paid plans, and the data Windows desktops use, with optional limits.
- **Ready for signing:** Windows, macOS and App Store builds are signed as soon as the certificates are set, and updates can be signed too.
- **Versions for the API and for terminal messages**, so older apps keep working after a server update. Apps from 0.3 still work.
- The website's terminal page is split into parts, and all apps share one connection to the server.
- Upgrading: run the installer again. Going back to 0.3 works too.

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
