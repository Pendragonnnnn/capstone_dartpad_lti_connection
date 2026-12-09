import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'package:dartpad/dartpad.dart';
import 'package:web/web.dart' as web;

web.HTMLElement _el(String id) =>
    web.document.querySelector('#$id')! as web.HTMLElement;

// Monaco, wrapped in index.html as window.codeEditor (a promise of this object).
extension type _Editor(JSObject _) implements JSObject {
  @JS('getValue')
  external JSString _getValue();
  external void setValue(JSString text, JSString path);
  external void lock();
  external void onChange(JSFunction callback);
  String get value => _getValue().toDart;
  void show(String path, String text) => setValue(text.toJS, path.toJS);
}

Future<void> main() async {
  final runButton = _el('run') as web.HTMLButtonElement;
  final hotReloadButton = _el('hot-reload') as web.HTMLButtonElement;
  final hotRestartButton = _el('hot-restart') as web.HTMLButtonElement;
  final codeBox = _Editor(
    await web.window
        .getProperty<JSPromise<JSObject>>('codeEditor'.toJS)
        .toDart,
  );
  final fileList = _el('file-list') as web.HTMLUListElement;
  final status = _el('status');
  final preview = _el('preview');

  final files = <String, String>{
    'pubspec.yaml': '''
name: multi_file_demo
environment:
  sdk: ^3.13.0
dependencies:
  flutter:
    sdk: flutter
''',
    'lib/main.dart': '''
import 'package:flutter/material.dart';
import 'helper.dart';

void main() => runApp(const MyApp());

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      home: Scaffold(
        appBar: AppBar(title: const Text('Multi-file DartPad')),
        body: Center(
          child: Text(greeting('DartPad')),
        ),
      ),
    );
  }
}
''',
    'lib/helper.dart': '''
String greeting(String name) => 'Hello, \$name! (from helper.dart)';
''',
  };

  var currentFile = 'lib/main.dart';
  var hasStartedOnce = false;

  // ---- Starter files from Moodle (Adapter, via web/exam.js) ----
  // If the teacher uploaded files on "Exam files and tests", they replace the demo files above.
  // No files (or no Moodle connection) = keep the demo files.
  try {
    if (globalContext.has('examStarterFiles')) {
      final json = await globalContext
          .callMethod<JSPromise<JSString?>>('examStarterFiles'.toJS)
          .toDart;
      if (json != null) {
        final teacher = jsonDecode(json.toDart) as Map<String, dynamic>;
        if (teacher.isNotEmpty) {
          final demoPubspec = files['pubspec.yaml']!;
          files
            ..clear()
            ..addAll(teacher.map((path, content) => MapEntry(path, '$content')));
          // DartPad needs a pubspec.yaml to resolve packages.
          files.putIfAbsent('pubspec.yaml', () => demoPubspec);
          currentFile = files.containsKey('lib/main.dart')
              ? 'lib/main.dart'
              : files.keys.firstWhere((p) => p.endsWith('.dart'), orElse: () => files.keys.first);
        }
      }
    }
  } catch (e) {
    print('Starter files from Moodle not loaded: $e');
  }

  void setStatus(String text) => status.textContent = text;

  void setActionButtonsDisabled(bool disabled) {
    runButton.disabled = disabled;
    hotReloadButton.disabled = disabled || !hasStartedOnce;
    hotRestartButton.disabled = disabled || !hasStartedOnce;
  }

  Future<void> syncWorkspaceFiles(dynamic ws) async {
    files[currentFile] = codeBox.value;
    for (final entry in files.entries) {
      await ws.writeFileFromText(entry.key, entry.value);
    }
  }

  void renderFileList() {
    fileList.textContent = '';
    for (final path in files.keys.toList()..sort()) {
      final li = web.document.createElement('li') as web.HTMLLIElement;
      li.textContent = path;
      if (path == currentFile) li.className = 'active';
      li.addEventListener(
        'click',
        ((web.Event _) {
          files[currentFile] = codeBox.value;
          currentFile = path;
          codeBox.show(path, files[path]!);
          renderFileList();
        }).toJS,
      );
      fileList.append(li);
    }
  }

  codeBox.show(currentFile, files[currentFile]!);
  renderFileList();

  codeBox.onChange(((JSAny? _) => files[currentFile] = codeBox.value).toJS);

  hotReloadButton.disabled = true;
  hotRestartButton.disabled = true;

  // ---- Bridge for the exam bar (web/exam.js): timer + Submit live there ----
  // examGetFiles() -> JSON text of all files, examLock() -> editor read-only,
  // examSetFiles(json) -> restore autosaved files after a reload.
  JSString examGetFiles() {
    files[currentFile] = codeBox.value;
    return jsonEncode(files).toJS;
  }

  void examLock() {
    codeBox.lock();
  }

  void examSetFiles(JSString json) {
    try {
      final saved = jsonDecode(json.toDart) as Map<String, dynamic>;
      saved.forEach((path, content) {
        if (files.containsKey(path) && content is String) files[path] = content;
      });
      codeBox.show(currentFile, files[currentFile]!);
      renderFileList();
    } catch (e) {
      print('Could not restore autosave: $e');
    }
  }

  globalContext.setProperty('examGetFiles'.toJS, examGetFiles.toJS);
  globalContext.setProperty('examLock'.toJS, examLock.toJS);
  globalContext.setProperty('examSetFiles'.toJS, examSetFiles.toJS);

  try {
    setStatus('Loading worker…');

    final sdk = DartPadSdk(
      assetBaseUrl: Uri.base.resolve('./flutter_sdk'),
    );
    final dartpad = await sdk.dedicatedWorker();
    final ws = await dartpad.createWorkspace();

    setStatus('Writing files…');
    for (final entry in files.entries) {
      await ws.writeFileFromText(entry.key, entry.value);
    }

    setStatus('Resolving packages…');
    await ws.pub(command: 'get');

    setStatus('Creating sandbox…');
    preview.textContent = '';
    final iframe = await sdk.createSandboxedIframe(preview);
    final sandbox = await ws.connectSandboxedIframe(iframe.port);
    sandbox.console.listen((m) {
      print('[${m.level.name}] ${m.message}');
    });

    setStatus('Ready. Press Run.');
    runButton.disabled = false;

    runButton.addEventListener(
      'click',
      ((web.Event _) async {
        setActionButtonsDisabled(true);
        setStatus('Compiling…');
        await syncWorkspaceFiles(ws);

        try {
          await sandbox.run('lib/main.dart', mode: 'flutter');
          hasStartedOnce = true;
          setStatus('Running');
        } catch (e) {
          setStatus('Compile error: $e');
        } finally {
          setActionButtonsDisabled(false);
        }
      }).toJS,
    );

    hotReloadButton.addEventListener(
      'click',
      ((web.Event _) async {
        setActionButtonsDisabled(true);
        setStatus('Hot reloading…');
        await syncWorkspaceFiles(ws);

        try {
          await sandbox.hotReload();
          setStatus('Hot reloaded');
        } catch (e) {
          setStatus('Hot reload error: $e');
        } finally {
          setActionButtonsDisabled(false);
        }
      }).toJS,
    );

    hotRestartButton.addEventListener(
      'click',
      ((web.Event _) async {
        setActionButtonsDisabled(true);
        setStatus('Hot restarting…');
        await syncWorkspaceFiles(ws);

        try {
          await sandbox.hotRestart();
          setStatus('Hot restarted');
        } catch (e) {
          setStatus('Hot restart error: $e');
        } finally {
          setActionButtonsDisabled(false);
        }
      }).toJS,
    );
    
  } catch (e) {
    setStatus('Failed to start: $e');
  }
}