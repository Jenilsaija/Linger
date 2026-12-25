**Preview release.** Linger keeps your terminals running so you can pick them up on another device.
Please try it and report problems. Do not rely on it for important work yet.

## New in 0.4.1

- Many fixes in the phone app, the desktop app and on the website: tidy forms, keyboard, scrolling, narrow windows, themes. The full list is in `CHANGELOG.md`.
- The phone app no longer fills in a server address. Enter the address of your own Linger server.
- **On phones this installs as a new app.** Remove the old Linger afterwards. Servers saved on the phone itself and its SSH key do not move over.
- Closing the tab of a cloud session in the desktop app now asks whether to leave it running.

New in 0.4: one list of sessions, sound from Windows desktops, passkey sign-in in the phone apps. Admins need a passkey to open the admin page.

## Download

| Your device | File |
|---|---|
| Windows 10 or 11 | `win-x64-setup.exe` (Arm PCs: `win-arm64-setup.exe`) |
| Mac with Apple silicon (M1 or later) | `mac-arm64.dmg` |
| Mac with an Intel processor | `mac-x64.dmg` |
| Ubuntu or Debian | `linux-amd64.deb` (Arm: `linux-arm64.deb`) |
| Fedora or openSUSE | `linux-x86_64.rpm` (Arm: `linux-aarch64.rpm`) |
| Other Linux | `.AppImage` or `.tar.gz` |
| Android 8 or later | `android.apk` |
| iPhone or iPad | `ios-unsigned.ipa` (see below) |
| Your own server | `linger-server-….tar.gz` |

## Opening it the first time

These files are not signed with paid Apple or Microsoft certificates, so your system will warn you. Only continue if you
downloaded them from this page. `SHA256SUMS.txt` lets you check a download.

- **Windows:** choose **More info**, then **Run anyway**.
- **Mac:** open Linger once, then go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Android:** allow your browser to install apps when asked. You may have to uninstall this version before installing a later one.
- **iPhone and iPad:** Apple does not allow direct installs. Sign the file with your own Apple ID using a tool such as
  AltStore or Sideloadly. With a free Apple ID it must be renewed every 7 days.

## What needs a server

Local terminals (PowerShell, Command Prompt, WSL, Git Bash, zsh, bash) and direct SSH work in the desktop app straight away.
Cloud sessions, the phone apps and **My computers** need a Linger server. To run your own on Ubuntu 22.04+ or Debian 12+:

    tar -xzf linger-server-*.tar.gz && cd linger-server-*/
    sudo ./deploy/install.sh terminal.example.com

## Known limits

- **My computers has not had an outside security review.** It is off by default.
- **Windows desktops (RDP) are new.** File transfer and printing are not supported, and it has not been tried on real phones.
- Phone notifications are off in these files: they need the publisher's Google and Apple accounts.
- Only the Windows installer and the AppImage can update themselves. Others show a link.
