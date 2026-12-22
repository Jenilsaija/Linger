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
`.github/workflows/apps.yml` builds the APK and an unsigned iOS app.

## Not done yet
Push notifications (needs a Firebase and an Apple account), passkey sign-in, direct SSH from the phone, store signing.

## Release signing
Without a key of your own, each build machine signs the APK with a temporary key, so users must uninstall before updating.
To fix that, create a keystore once with `keytool`, keep it safe, and add these GitHub Actions secrets:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` (the same for the store and the key) and `ANDROID_KEY_ALIAS`.
The iOS file is unsigned; TestFlight and the App Store need an Apple developer account.
