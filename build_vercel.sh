#!/usr/bin/env bash
set -euo pipefail

SDK_DIR="/tmp/flutter_sdk"
mkdir -p /tmp/sdk_extract "${SDK_DIR}" build/web/flutter_sdk

curl -fsSL "https://github.com/Pendragonnnnn/capstone_dartpad_mini_poc/releases/download/sdk-v1/flutter_sdk.zip" -o /tmp/flutter_sdk.zip
unzip -q /tmp/flutter_sdk.zip -d /tmp/sdk_extract

if [ -d "/tmp/sdk_extract/flutter_sdk" ]; then
  cp -r /tmp/sdk_extract/flutter_sdk/* "${SDK_DIR}/"
else
  cp -r /tmp/sdk_extract/* "${SDK_DIR}/"
fi

chmod -R +x "${SDK_DIR}/bin"
export PATH="${SDK_DIR}/bin:${SDK_DIR}/bin/cache/dart-sdk/bin:${PATH}"

dart pub get
dart compile wasm -O2 web/main.dart -o build/web/main.wasm
cp web/index.html build/web/
cp -r "${SDK_DIR}/"* build/web/flutter_sdk/