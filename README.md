## Setup (`dartpad` 0.2.0)

### 1. Install Dependencies (`dart pub get`)

From your project root, run `dart pub get` so `dartpad-0.2.0` is downloaded into your Pub cache:

```powershell
dart pub get
```

### 2. Get the DartPad SDKs (Choose Option A or Option B)

On Windows, running `dartpad setup flutter` directly on `dartpad` (`0.2.0`) fails with `StandardFileSystem only supports file:* and data:* URIs`, because `pkgConfigPath` and `outlinePath` are passed as raw Windows paths (such as `c:/Users/...`) instead of `file://` URIs.

You can either use the `flutter_sdk` folder shared in the telegram group (Optiona A) or patch the cached package to install it yourself (Option B). 

#### Option A: Use the Shared `flutter_sdk` Folder (Fastest and Easiest)

1. Download the `flutter_sdk` folder shared in the group.
2. Place it inside your project's `web/` directory so you have `web/flutter_sdk/`:

```text
your-project/
└── web/
    └── flutter_sdk/
```

3. Then install the Dart SDK, run (In your project root):

```powershell
dart run dartpad setup dart -o ./web/dart_sdk
```

Your project should look like this:

```text
your-project/
└── web/
    └── flutter_sdk/
    └── dart_sdk/
```

4. Proceed to **Step 3**.

#### Option B: Patch `flutter.dart` in pub cache and install in on your own

1. Open this file on your machine (adjusting the path if your `PUB_CACHE` or Windows user folder differs):

```text
C:\Users\<YOUR-USERNAME>\AppData\Local\Pub\Cache\hosted\pub.dev\dartpad-0.2.0\lib\src\setup\flutter.dart
```

2. Around lines 462–475, wrap `pkgConfigPath` and `outlinePath` in `Uri.file(...).toString()`:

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

3. Run the setup commands from your project root:

```powershell
dart run dartpad setup dart -o ./web/dart_sdk
dart run dartpad setup flutter -o ./web/flutter_sdk
```

Your project should look like this:

```text
your-project/
└── web/
    └── flutter_sdk/
    └── dart_sdk/
```

### 3. Serve the Web App with `build_runner`

Start the local development server on port `8080`:

```powershell
dart run build_runner serve web:8080
```

Once running, open `http://localhost:8080` in your browser.