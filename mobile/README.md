# Linger for Android and iOS

One Capacitor app for phones and tablets. Its pages are `../client/mobile.html` and `src/mobile*.js`, bundled into `www/`.

| What you can open | Android | iPhone and iPad |
|---|---|---|
| Terminals on your own computers (PowerShell, WSL, zsh, bash) | Yes | Yes |
| Cloud sessions and saved SSH hosts | Yes | Yes |
| A shell on the phone itself | Yes, Android's basic `sh` | No: iOS does not allow it |

To reach a computer: install Linger on it, sign in, and turn on **Share this computer**. On the phone, tap the computer
and compare the code on both screens.

## Build
Needs Node 24, and Android Studio (Android) or a Mac with Xcode (iOS).
```sh
(cd ../client && npm ci) && npm ci
npm run android   # or: npm run ios
```
`.github/workflows/apps.yml` builds a test APK and an iOS simulator app.

## Not done yet
Push notifications (needs a Firebase and an Apple account), passkey sign-in, direct SSH from the phone, store signing.
