# Linger desktop

The Linger terminal UI as a desktop app (Windows, macOS, Linux). It opens **local shells** (PowerShell, cmd, WSL, Git Bash, zsh, bash...) and connects **directly over SSH** to machines on your own network, for example `192.168.1.20`, with no connector or script on the other machine and nothing going through the cloud. Sign in to use your cloud sessions in the same window, and to reach this computer's terminals from your phone or another computer (**Share this computer**, off by default).

See [SECURITY.md](SECURITY.md) for the design.

## Run it
```bash
cd desktop
npm install          # electron + node-pty (native module, needs a C++ toolchain; prebuilt on most platforms)
npm start            # builds the shared UI (../client) into ./ui and launches
npm test             # unit tests for validation, ssh arguments, key storage
node test/smoke.mjs  # opens every shell in the real app (needs: npm install --no-save playwright-core)
npm run dist         # installers via electron-builder (sign them for distribution)
```
Windows needs the OpenSSH Client (Settings → Optional features). macOS and Linux ship it.

## Layout
- `main.js` windows, protocol, IPC guard. `preload.cjs` the only bridge. `src/` validation, shells, ssh arguments, host store, pty host.
- The UI is `../client/desktop.html` + `src/desktop.js`; it talks to the app through `src/transport.js` (`LocalTransport`).
