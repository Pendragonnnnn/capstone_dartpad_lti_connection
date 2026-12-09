#!/usr/bin/env bash
set -euo pipefail

echo "[1/5] Preparing directories..."
mkdir -p /tmp/sdk_extract /tmp/dart-sdk build/web/flutter_sdk

echo "[2/5] Downloading flutter_sdk.zip..."
curl -fsSL "https://github.com/Pendragonnnnn/capstone_dartpad_mini_poc/releases/download/sdk-v1/flutter_sdk.zip" -o /tmp/flutter_sdk.zip

echo "[3/5] Extracting SDK bundle..."
unzip -q /tmp/flutter_sdk.zip -d /tmp/sdk_extract

if [ -d "/tmp/sdk_extract/flutter_sdk" ]; then
  cp -r /tmp/sdk_extract/flutter_sdk/* build/web/flutter_sdk/
else
  cp -r /tmp/sdk_extract/* build/web/flutter_sdk/
fi
ls -la build/web/flutter_sdk

echo "[4/5] Ensuring Dart SDK is available..."
if ! command -v dart >/dev/null 2>&1; then
  curl -fsSL "https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-linux-x64-release.zip" -o /tmp/dart-sdk.zip
  unzip -q /tmp/dart-sdk.zip -d /tmp/dart-sdk
  if [ -d "/tmp/dart-sdk/dart-sdk/bin" ]; then
    export PATH="/tmp/dart-sdk/dart-sdk/bin:${PATH}"
  else
    export PATH="/tmp/dart-sdk/bin:${PATH}"
  fi
fi
dart --version

echo "[5/5] Installing packages and building build/web..."
dart pub get
dart compile wasm -O2 web/main.dart -o build/web/main.wasm
cp web/index.html build/web/
cp web/sw.js build/web/
[ -f web/styles.css ] && cp web/styles.css build/web/ || true
cp web/exam.js build/web/
# Monaco editor, self-hosted so sw.js can cache it for offline exams
(cd /tmp && npm pack monaco-editor@0.52.2 --silent && tar xzf monaco-editor-0.52.2.tgz)
mkdir -p build/web/monaco && cp -r /tmp/package/min/vs build/web/monaco/vs
ls -la build/web