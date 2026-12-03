#!/usr/bin/env bash
set -euo pipefail

mkdir -p /tmp/sdk_extract /tmp/flutter_sdk build/web/flutter_sdk

curl -fsSL "https://github.com/Pendragonnnnn/capstone_dartpad_mini_poc/releases/download/sdk-v1/flutter_sdk.zip" -o /tmp/flutter_sdk.zip
unzip -q /tmp/flutter_sdk.zip -d /tmp/sdk_extract

ls -la /tmp/sdk_extract

if [ -d "/tmp/sdk_extract/flutter_sdk/bin" ]; then
  SDK_SRC="/tmp/sdk_extract/flutter_sdk"
elif [ -d "/tmp/sdk_extract/bin" ]; then
  SDK_SRC="/tmp/sdk_extract"
else
  SDK_SRC="$(find /tmp/sdk_extract -maxdepth 3 -type d -name bin -printf '%h\n' | head -n 1)"
fi

if [ -z "${SDK_SRC}" ] || [ ! -d "${SDK_SRC}/bin" ]; then
  echo "Could not find a valid SDK directory containing bin/ inside /tmp/sdk_extract" >&2
  find /tmp/sdk_extract -maxdepth 3 >&2
  exit 1
fi

cp -r "${SDK_SRC}/"* /tmp/flutter_sdk/
chmod -R +x /tmp/flutter_sdk/bin
export PATH="/tmp/flutter_sdk/bin:/tmp/flutter_sdk/bin/cache/dart-sdk/bin:${PATH}"

dart pub get
dart compile js -O2 web/main.dart -o build/web/main.dart.js
cp web/index.html build/web/
cp -r /tmp/flutter_sdk/* build/web/flutter_sdk/