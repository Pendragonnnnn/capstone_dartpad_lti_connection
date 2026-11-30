## Setup (`dartpad` 0.2.0)

### IMPORTANT: You Need to Modify `dartpad` 0.2.0 folder (Just for installing the Flutter SDK, you can revert it back after)

During `dartpad setup flutter`, `dartpad` (`0.2.0`) passes file paths (`pkgConfigPath` and `outlinePath`) as plain Windows path strings (such as `c:/Users/...`) instead of `file://` URIs. This happens because `dartpad` `0.2.0` was written and tested on macOS/Linux. On Windows, URI parsing treats the drive letter (`c:`) as an invalid URI scheme, causing:

`StandardFileSystem only supports file:* and data:* URIs`

Wrapping those paths with `Uri.file(...).toString()` converts them into `file:///...` URIs so the compiler can read them on Windows.

### 1. Install Dependencies (`dart pub get`)

From your project root, run `dart pub get` so `dartpad-0.2.0` is downloaded into your Pub cache:

```powershell
dart pub get
```

### 2. Patch `flutter.dart` in Pub Cache

Open this file on your machine (adjusting the username/path if your `PUB_CACHE` or Windows user folder differs):

```text
C:\Users\U-ser\AppData\Local\Pub\Cache\hosted\pub.dev\dartpad-0.2.0\lib\src\setup\flutter.dart
```

Around lines 462–475, update `pkgConfigPath` and `outlinePath` to use `Uri.file(...).toString()`:

```diff
   _runSync(ctx.dartAotRuntimeBin, [
     kernelWorkerPath,
     '--target',
     'ddc',
     '--summary-only',
     '--track-creation-locations',
     '--packages-file',
-    pkgConfigPath,
+    Uri.file(pkgConfigPath).toString(),
     '--dart-sdk-summary',
-    outlinePath,
+    Uri.file(outlinePath).toString(),
     '--output',
     outputDillPath,
     ...compileSources.expand((s) => ['--source', s]),
   ], ctx.myappDir);
```

### 3. Set Up the DartPad SDKs

Run the setup commands from your project root (use separate output folders so `setup dart` and `setup flutter` do not overwrite each other):

```powershell
dart run dartpad setup dart -o ./web/dart_sdk
dart run dartpad setup flutter -o ./web/flutter_sdk
```

### 4. Serve the Web App with `build_runner`

Start the local development server on port `8080`:

```powershell
dart run build_runner serve web:8080
```

Once running, open `http://localhost:8080` in your browser.