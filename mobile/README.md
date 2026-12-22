# Linger for Android and iOS

One Capacitor app for phones and tablets. Its pages are `../client/mobile.html` and `src/mobile*.js`, bundled into `www/`.

| What you can open | Android | iPhone and iPad |
|---|---|---|
| Terminals on your own computers (PowerShell, WSL, zsh, bash) | Yes | Yes |
| Cloud sessions and saved SSH hosts | Yes | Yes |
| Windows desktops saved on the website | Yes | Yes |
| SSH straight from the phone, also on your own network | Yes | Yes |
| A shell on the phone itself | Yes, Android's basic `sh` | No: iOS does not allow it |

To reach a computer: install Linger on it, sign in, and turn on **Share this computer**. On the phone, tap the computer
and compare the code on both screens.

## Build
Needs Node 24, and Android Studio (Android) or a Mac with Xcode (iOS).
```sh
(cd ../client && npm ci) && npm ci
npm run android   # or: npm run ios
```
`.github/workflows/apps.yml` builds the APK and an unsigned iOS app.

## Not done yet
Passkey sign-in, store signing. Notifications are written but need Firebase and Apple accounts: see `../deploy/README.md`.

## SSH from the phone
`../client/src/phone-ssh.js` is the client and `LingerNetPlugin` (Java, Swift) the TCP connection. The key is ECDSA P-256, made on the
phone and kept in its Keystore or Keychain. Servers must offer ECDH (NIST curves), AES-256 and an RSA or ECDSA host key, which OpenSSH
does by default. The connection ends when the system stops the app in the background; use tmux to keep work running.

## Release signing
Without a key of your own, each build machine signs the APK with a temporary key, so users must uninstall before updating.
To fix that, create a keystore once with `keytool`, keep it safe, and add these GitHub Actions secrets:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` (the same for the store and the key) and `ANDROID_KEY_ALIAS`.
The iOS file is unsigned; TestFlight and the App Store need an Apple developer account.
