#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Local personal-team installation. Public app settings come from .env.local.
export APP_VARIANT=production
export EXPO_PUBLIC_API_URL=https://talkito-mu.vercel.app
iphone_id="${TALKITO_IPHONE_ID:-00008101-000258AA2106001E}"
apple_team="${TALKITO_APPLE_TEAM:-4CGB4M942R}"
build_dir="${TALKITO_IOS_BUILD_DIR:-/private/tmp/talkito-iphone-build}"

if [[ ! -d ios/Talkito.xcworkspace ]]; then
  npx --no-install expo prebuild --platform ios --no-install
  (cd ios && pod install)
fi

# Free Apple teams cannot provision remote push notifications.
/usr/libexec/PlistBuddy -c 'Delete :aps-environment' ios/Talkito/Talkito.entitlements 2>/dev/null || true
# Expo Constants' generated command must quote paths containing spaces.
python3 - <<'PY'
from pathlib import Path
import re
project = Path('ios/Pods/Pods.xcodeproj/project.pbxproj')
old = 'bash -l -c \\"$PODS_TARGET_SRCROOT/../scripts/get-app-config-ios.sh\\"'
new = 'bash -l \\"$PODS_TARGET_SRCROOT/../scripts/get-app-config-ios.sh\\"'
source = project.read_text()
fixed = ('export PROJECT_ROOT=\\"$PODS_ROOT/../..\\"\\n'
         'export PROJECT_DIR=Pods\\n' + new)
if fixed not in source:
    source = source.replace(old, new).replace(new, fixed)
    project.write_text(source)
app_project = Path('ios/Talkito.xcodeproj/project.pbxproj')
source = app_project.read_text()
pattern = r'`(\\"\$NODE_BINARY\\" --print [^`]+react-native-xcode\.sh[^`]+)`'
updated = re.sub(pattern, lambda m: 'bash \\"$(' + m.group(1) + ')\\"', source)
if updated != source:
    app_project.write_text(updated)
PY
xcodebuild -workspace ios/Talkito.xcworkspace -scheme Talkito \
  -configuration Release -destination "id=$iphone_id" \
  -derivedDataPath "$build_dir" -allowProvisioningUpdates \
  -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM="$apple_team" \
  CODE_SIGN_STYLE=Automatic build
python3 - "$build_dir" <<'PY'
import json
from pathlib import Path
import sys
app = Path(sys.argv[1]) / 'Build/Products/Release-iphoneos/Talkito.app'
config = json.loads((app / 'EXConstants.bundle/app.config').read_text())
assert config['scheme'] == 'talkito', 'Missing production URI scheme'
assert (app / 'main.jsbundle').exists(), 'Missing standalone JavaScript'
print('Verified packaged Expo manifest and standalone JavaScript.')
PY
xcrun devicectl device install app --device "$iphone_id" \
  "$build_dir/Build/Products/Release-iphoneos/Talkito.app"
xcrun devicectl device process launch --device "$iphone_id" com.talkito.app
