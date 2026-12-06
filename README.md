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
## Exam mode: timer + Submit (LTI)

Students open the exam from Moodle (LTI 1.3). After the launch, the page shows the student's name, a countdown and a **Submit** button.

**How it works**
- `api/lti/launch.js` checks Moodle's token, then sets a signed `exam_session` cookie (student ID, activity ID, course ID, start time, deadline, return URL). It is signed with `LTI_SECRET`, so the deadline cannot be changed in the browser.
- `api/exam/session.js` (GET): the page asks who the student is and when time is up. If there is no session, the page stays locked with "Open this exam from Moodle".
- `api/exam/submit.js` (POST): checks the session and the deadline on the server (plus 60 s grace), checks the files, returns a signed receipt (SHA-256 of every file). It does **not** store the code yet; the Moodle adapter will do that later, using this receipt.
- `web/exam.js`: timer, Submit (with a confirm box), auto-submit when the time is up (retries if the network fails), autosave in the browser every 5 s, warnings at 5 min and 1 min.
- `web/main.dart`: only a small bridge (`examGetFiles`, `examLock`, `examSetFiles`) so `exam.js` can read the files and lock the editor.

**Exam duration**
- In Moodle, open the External tool activity settings, click **Show more…**, and in **Custom parameters** add: `duration=60` (minutes, 1–600). Each exam activity can have its own duration. (It can also be set once for the whole tool in the tool configuration.)
- If it is missing, the `EXAM_DURATION_MIN` env var is used, and if that is missing too, 60 minutes.
- The timer starts at the launch. Opening the activity again from Moodle starts a new timer (no database yet). The code is kept in the browser's autosave.

**Teachers** (Instructor role) get "Teacher preview": no timer, no Submit.

No new env vars are required (`EXAM_DURATION_MIN` is optional).


## Moodle Adapter: starter files from Moodle + answers saved in Moodle

With the Moodle Adapter plugin (`local_examconnect`, v1.4) installed in Moodle, the website:
1. reads the exam the teacher set up on **"Exam files and tests"** (starter files, duration) and loads the starter files into DartPad instead of the demo files;
2. on Submit, saves the student's files in Moodle. The teacher sees them under **"Web exam submissions"** (view + download all as zip).

The website server calls Moodle's web service (REST) with the bot user's token:
- `local_examconnect_get_exam` in `api/lti/launch.js` (duration) and `api/exam/content.js` (starter files)
- `local_examconnect_submit` in `api/exam/submit.js`

**Vercel env vars**
| Name | Value |
|---|---|
| `MOODLE_URL` | Moodle's public **https** address, e.g. `https://consumer-swapping-ammonia.ngrok-free.dev` (Vercel cannot reach a local IP) |
| `MOODLE_WS_TOKEN` | Token of `examconnect_bot` for the "ExamConnect" web service (Moodle → Site administration → Server → Web services → Manage tokens) |

Without these two, everything works as before (demo files, Submit gives a receipt only).

**Rules**
- Duration: the Adapter's "Time limit" wins; if it is 0 or not set, the LTI custom parameter `duration=…` is used, then `EXAM_DURATION_MIN`, then 60.
- Teacher's starter files should include `lib/main.dart` (Run starts it). If there is no `pubspec.yaml`, the demo pubspec is used.
- If Moodle cannot be reached on Submit, nothing is marked as submitted: the student sees "Submit failed" and can press Submit again.
- If the student already submitted and "allow resubmit" is off, the page shows "Already submitted".

**LTI only for one activity:** in Moodle, on that External tool activity → Show more… → Custom parameters, add `adapter=off`. That activity uses the demo files and Submit only gives a receipt (nothing is saved in Moodle). Other activities still use the Adapter.


## LTI grade service (AGS): answer as a grade comment for "LTI only" exams

For an activity with `adapter=off`, the website can still send the answer back through the standard LTI grade service: the files are joined as text and appear in **Grades → User report → Feedback** (no Adapter needed, but only one text comment, no files/zip).

**Setup**
1. Vercel env var `LTI_PRIVATE_KEY` = the website's own RSA private key (PEM). Make one with Node:
   `node -e "const c=require('crypto');console.log(c.generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}))"`
   Its public half appears automatically at `/api/lti/jwks`.
2. Moodle → Manage tools → DartPad Exam (settings) → Services → **IMS LTI Assignment and Grade Services**: "Use this service for grade sync and column management".
3. On the LTI-only activity → Privacy → tick **Accept grades from the tool**.

`MOODLE_URL` (if set) is used to reach Moodle's token and grade addresses. Without `LTI_PRIVATE_KEY`, nothing changes.
