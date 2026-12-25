#!/usr/bin/env bash
# Builds the signed App Store version and, with --upload, sends it to App Store Connect (it then appears in TestFlight).
# Needs a Mac with Xcode, `npm run sync -- ios` done, and an App Store Connect API key with the "App Manager" role:
#   APPLE_TEAM_ID  ASC_KEY_ID  ASC_ISSUER_ID  ASC_KEY_FILE (the AuthKey_….p8 file)
# Xcode makes the certificate and profile by itself with that key. Used by .github/workflows/apps.yml and by hand.
set -euo pipefail
cd "$(dirname "$0")/App"
for v in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_FILE; do [ -n "${!v:-}" ] || { echo "$v is not set" >&2; exit 1; }; done
[[ "$APPLE_TEAM_ID" =~ ^[A-Z0-9]{10}$ ]] || { echo "APPLE_TEAM_ID must be 10 letters and digits" >&2; exit 1; }
[ -f "$ASC_KEY_FILE" ] || { echo "ASC_KEY_FILE does not exist" >&2; exit 1; }
[ -f App/public/index.html ] || { echo "Run 'npm run sync -- ios' in mobile/ first" >&2; exit 1; }
KEY=$(cd "$(dirname "$ASC_KEY_FILE")" && pwd)/$(basename "$ASC_KEY_FILE")
VERSION=$(node -p "require('../../package.json').version"); BUILD=${BUILD_NUMBER:-$(date -u +%Y%m%d%H%M)}
OUT=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/linger-store.XXXXXX"); DEST=export; [ "${1:-}" != --upload ] || DEST=upload
AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$KEY" -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
xcodebuild archive -project App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' -archivePath "$OUT/Linger.xcarchive" -quiet \
  MARKETING_VERSION="${VERSION%%-*}" CURRENT_PROJECT_VERSION="$BUILD" DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CODE_SIGN_IDENTITY="Apple Development" CODE_SIGN_ENTITLEMENTS=App.entitlements "${AUTH[@]}"
cat > "$OUT/options.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string><key>destination</key><string>$DEST</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string><key>signingStyle</key><string>automatic</string>
<key>uploadSymbols</key><true/><key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
P
xcodebuild -exportArchive -archivePath "$OUT/Linger.xcarchive" -exportOptionsPlist "$OUT/options.plist" -exportPath "$OUT/export" "${AUTH[@]}"
if [ $DEST = upload ]; then echo "Version $VERSION ($BUILD) was sent to App Store Connect."; else ls -l "$OUT/export"; fi
