# Linger desktop: security design

Goal: let you open local shells and SSH to machines on your own network from the Linger UI, while keeping the attack surface as small as we can make it. No software can honestly be called "unhackable"; this document says what is protected, how, and what is not.

## What the app can do
- Start local shells that it detected itself, and `ssh` sessions for hosts you saved.
- Open your Linger cloud site in a separate window.

It never opens a listening network port, never runs a background service, has no telemetry and no auto-update channel that could be hijacked (updates are installed by you).

## Layers
1. **Two windows, two trust levels.**
   - The *terminal window* shows UI that is bundled inside the app and served from a private `app://` scheme. Its network access is blocked outright (every non-`app:` request is cancelled), so even a bug in the UI code cannot send data out or load remote code.
   - The *cloud window* shows your Linger website. It has **no bridge to the computer** (no preload, no IPC), its own storage, permissions limited to clipboard write and notifications, and navigation locked to your site's origin. A compromised website therefore cannot start a local shell.
2. **No Node in the UI.** `sandbox`, `contextIsolation`, `nodeIntegration: false`, `webviewTag: false`, `webSecurity`, no devtools in packaged builds, and a strict CSP (`default-src 'none'`, scripts only from the app itself).
3. **Small, validated IPC.** The preload exposes about a dozen functions. The main process only accepts a message if it comes from the main frame of our own window at our own origin, validates every field (see `src/validate.js`), rate-limits session creation, and caps input size and session count. The UI chooses a shell **by id** or a host **by id**: it never sends a program path, arguments, or a key path.
4. **No shell, ever.** Processes are started with argument arrays. Host names and user names are validated so they cannot begin with `-` or carry ssh syntax, and the destination always follows `--`.
5. **Shells come from fixed locations** (`/etc/shells`, `System32`, `Program Files`), not from a PATH search, so a planted `powershell.exe` is not run. Loader variables (`NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_*`, `ELECTRON_*`) are removed from the environment.
6. **Hardened SSH.** `-F` none (your own config cannot change behaviour), no agent forwarding, no X11, no port forwarding, `ProxyCommand`/`ProxyJump`/`KnownHostsCommand` off, no local commands, `IdentitiesOnly`, the SSH agent only if you enable it per host (and never forwarded). ssh runs with a minimal environment, so tokens in your shell's variables do not reach it.
7. **You confirm the server's identity.** First connection shows the fingerprint in the terminal and waits for you to type `yes`; a changed key is refused (`StrictHostKeyChecking=ask`, private hashed `known_hosts`).
8. **Keys.** Generated private keys are encrypted with the operating system keystore (macOS Keychain, Windows DPAPI, Linux Secret Service) via Electron `safeStorage`. If no keystore is available the app **refuses** to store a key. During a connection the key exists as a `0600` file in a `0700` run folder that is deleted when the session ends and swept on every start. Keys you pick yourself stay where they are and are only passed to ssh by path. Passwords are never stored.
9. **Hardened binary.** Packaged builds flip Electron fuses: no `RUN_AS_NODE`, no `NODE_OPTIONS`, no inspector flags, code loads only from the integrity-checked asar, encrypted cookies.
10. **Hygiene.** Saved data is a `0600` JSON file written atomically and re-validated on load; single-instance lock; sessions are killed when the window closes (with a confirmation); external links open only if they are `https` without credentials.

## What this does not protect against
- Malware already running as you: it can read your files and processes regardless of this app.
- A malicious server you choose to connect to: you are trusting it with that session.
- Windows and macOS installers must be code-signed by whoever distributes them; unsigned builds show OS warnings and can be tampered with in transit. Verify downloads.
- On Linux without a keyring, generated keys are unavailable (by design).

## Reporting
Tell whoever runs your Linger instance privately and give them time to fix it.
