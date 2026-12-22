# Linger desktop: security design

Goal: let you open local shells and SSH to machines on your own network from the Linger UI, while keeping the attack surface as small as we can make it. No software can honestly be called "unhackable"; this document says what is protected, how, and what is not.

## What the app can do
- Start local shells that it detected itself, and `ssh` sessions for hosts you saved.
- Show Windows desktops (RDP) you saved, straight from this computer or through your Linger server.
- Open your Linger website in a separate window.
- If you sign in: use your cloud sessions, and terminals on your other computers that you shared.
- **Only if you turn it on:** let devices you approve use the terminals on this computer ("Share this computer", below).

It has no telemetry and opens no port to the network. While you use a Windows desktop it listens on this computer only (`127.0.0.1`), as described below. Once a day it asks GitHub for the list of releases (you can turn this off); an update is installed only after you agree. It keeps running in the tray after you close the window while terminals are open or sharing is on; Quit ends it.

## Layers
1. **Two windows, two trust levels.**
   - The *terminal window* shows UI that is bundled inside the app and served from a private `app://` scheme. Its network access is blocked (every non-`app:` request is cancelled, except the one local socket for Windows desktops), so even a bug in the UI code cannot send data out or load remote code.
   - The *cloud window* shows your Linger website. It has **no bridge to the computer** (no preload, no IPC), its own storage, permissions limited to clipboard write and notifications, and navigation locked to your site's origin. A compromised website therefore cannot start a local shell.
   - Signing in, cloud sessions and sharing run in the main process (`src/cloud.js`), over HTTPS and WSS to your Linger address only. The terminal window still has no network access: it only receives session ids and text.
2. **No Node in the UI.** `sandbox`, `contextIsolation`, `nodeIntegration: false`, `webviewTag: false`, `webSecurity`, no devtools in packaged builds, and a strict CSP (`default-src 'none'`, scripts only from the app itself).
3. **Small, validated IPC.** The preload exposes about a dozen functions. The main process only accepts a message if it comes from the main frame of our own window at our own origin, validates every field (see `src/validate.js`), rate-limits session creation, and caps input size and session count. The UI chooses a shell **by id** or a host **by id**: it never sends a program path, arguments, or a key path.
4. **No shell, ever.** Processes are started with argument arrays. Host names and user names are validated so they cannot begin with `-` or carry ssh syntax, and the destination always follows `--`.
5. **Shells come from fixed locations** (`/etc/shells`, `System32`, `Program Files`), not from a PATH search, so a planted `powershell.exe` is not run. Loader variables (`NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_*`, `ELECTRON_*`) are removed from the environment.
6. **Hardened SSH.** `-F` none (your own config cannot change behaviour), no agent forwarding, no X11, no port forwarding, `ProxyCommand`/`ProxyJump`/`KnownHostsCommand` off, no local commands, `IdentitiesOnly`, the SSH agent only if you enable it per host (and never forwarded). ssh runs with a minimal environment, so tokens in your shell's variables do not reach it.
7. **You confirm the server's identity.** First connection shows the fingerprint in the terminal and waits for you to type `yes`; a changed key is refused (`StrictHostKeyChecking=ask`, private hashed `known_hosts`).
8. **Keys.** Generated private keys are encrypted with the operating system keystore (macOS Keychain, Windows DPAPI, Linux Secret Service) via Electron `safeStorage`. If no keystore is available the app **refuses** to store a key. During a connection the key exists as a `0600` file in a `0700` run folder that is deleted when the session ends and swept on every start. Keys you pick yourself stay where they are and are only passed to ssh by path. Passwords are never stored.
9. **Hardened binary.** Packaged builds flip Electron fuses: no `RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, code loads only from the integrity-checked asar, encrypted cookies.
10. **Hygiene.** Saved data is a `0600` JSON file written atomically and re-validated on load; single-instance lock; sessions are ended when you quit (with a confirmation); external links open only if they are `https` without credentials.

## Share this computer ("My computers")
This gives another device the ability to run commands as you, on this computer. It is the most sensitive feature in Linger.

- **Off by default.** Turning it on takes a native confirmation on this computer. The Linger server cannot turn it on.
- **You approve each device here.** A native dialog shows its name and a six-digit code that must match the one on the other screen. The default answer is Refuse; one question is shown at a time, and requests are ignored for 30 seconds after a refusal.
- **The server is not trusted.** Each device has its own key, made on the device. This computer checks that key on every connection, so a stolen Linger password or a compromised server does not give access to a device you have not approved here. The other device also remembers this computer's key and refuses if it changes.
- **End-to-end encrypted** (`src/e2e.mjs`): signed ephemeral ECDH (P-256), HKDF-SHA-256, AES-256-GCM with counters. The server relays bytes it cannot read, but it does see which devices connect, when, and how much they send. The code is bound to a commitment, so a relay that swaps keys has a one in a million chance per attempt.
- **You stay in control.** Notification on connect, connected devices in the tray, a local activity log, "Disconnect all", and removal per device, which cuts it off at once.
- The Linger sign-in, this computer's key and the approved list are encrypted with the operating system keystore. Without one, sign-in is refused.

**This protocol is our own combination of standard parts and has not been reviewed by an outside expert. Get that review before offering it to customers.**

An approved phone is as powerful as your keyboard. If you lose it, remove it here or sign it out from your account page.

## Windows desktops
- The RDP client is WebAssembly inside the sandboxed window, so a hostile RDP server attacks a sandbox and not the main process.
- Its only way out is a WebSocket to the app itself on `127.0.0.1`. That socket needs the app's own origin, a random path made at every start, and a ticket that works once and names a host you saved. Websites and other programs cannot use it.
- You type the Windows password each time. With Network Level Authentication it is encrypted for that PC. Without it you are warned first.
- The PC's certificate is remembered at the first connection and a different one is refused. The first connection itself is trusted without a check, so make it on a network you trust.
- The clipboard is shared only after you turn it on for that connection.

## Updates
Downloads come from this project's GitHub releases over HTTPS and are checked against the checksum published there. Until the installers are code-signed, that means trusting the GitHub account: someone who took it over could publish a bad update.

## What this does not protect against
- Malware already running as you: it can read your files and processes regardless of this app.
- A malicious server you choose to connect to: you are trusting it with that session.
- Windows and macOS installers must be code-signed by whoever distributes them; unsigned builds show OS warnings and can be tampered with in transit. Verify downloads.
- On Linux without a keyring, generated keys are unavailable (by design).

## Reporting
Tell whoever runs your Linger instance privately and give them time to fix it.

## Windows desktops: the connection helper

A small separate program, `rdptls` (source in `rdptls/`, Go standard library only), opens the encrypted connection to PCs whose certificate Electron's TLS
library refuses. It gets the PC's address and the encrypted traffic's plain side through its input and output, listens on nothing, stores nothing, and ends
with the session. It does not judge the certificate: the app compares it with the one it remembers before anything but the greeting is sent. With Network
Level Authentication the Windows password is encrypted for the PC once more inside this connection.
