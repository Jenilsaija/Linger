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

## Signing
Without certificates you get unsigned preview packages. Each certificate below is used as soon as its GitHub Actions secrets exist
(`scripts/make-config.cjs`, `.github/workflows/apps.yml`).

| What | Secrets |
|---|---|
| Updates, on every system | `LINGER_UPDATE_KEY` |
| macOS: Developer ID certificate and notarization | `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD`, `ASC_KEY_P8`, `ASC_KEY_ID`, `ASC_ISSUER_ID` |
| Windows with Azure Trusted Signing | `AZURE_SIGN_ENDPOINT`, `AZURE_SIGN_ACCOUNT`, `AZURE_SIGN_PROFILE`, `AZURE_SIGN_PUBLISHER`, `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` |
| Windows with a certificate file (certificates sold today keep the key in hardware or in the cloud, so they have no such file) | `WIN_CERT_PFX_BASE64`, `WIN_CERT_PASSWORD` |

Make the update key once: `openssl genpkey -algorithm ed25519 -out linger-update.pem`. The app gets its public half and from then on installs
only updates signed with it. **Keep a copy of the file.** Without it, apps already installed cannot update themselves any more.
A signed Mac app can also update itself.

## Layout
- `main.js` windows, protocol, IPC guard. `preload.cjs` the only bridge. `src/` validation, shells, ssh arguments, host store, pty host.
- The UI is `../client/desktop.html` + `src/desktop.js`; it talks to the app through `src/transport.js` (`LocalTransport`).
