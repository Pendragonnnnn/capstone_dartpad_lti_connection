// Exam bar: timer, Submit button, auto-submit when time is up, autosave.
// Talks to /api/exam/session and /api/exam/submit, and to the DartPad editor
// through window.examGetFiles / examLock / examSetFiles (defined in main.dart).
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const AUTOSAVE_MS = 5000;
  const RETRY_MS = 3000;
  const RETRY_FOR_MS = 55 * 1000; // server accepts up to 60 s after the deadline

  let session = null;
  let clockOffset = 0;   // server time - this computer's time
  let timerId = null;
  let autosaveId = null;
  let submitting = false;
  let done = false;

  const serverNow = () => Date.now() + clockOffset;

  // ---- Exam content from Moodle (Adapter) ----
  // Starts at once, so DartPad (main.dart) can wait for the teacher's starter files
  // before showing its demo files. Resolves to the content answer, or null.
  const contentPromise = fetch('/api/exam/content', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => r.json().catch(() => null))
    .then((d) => {
      if (d && !d.ok && d.message) console.warn('Exam content from Moodle not loaded:', d.message);
      return d && d.ok ? d : null;
    })
    .catch(() => null);

  // Called by main.dart: JSON text {path: content} of the teacher's starter files, or null = keep demo files.
  window.examStarterFiles = () => contentPromise.then((d) =>
    d && d.adapter && d.files && Object.keys(d.files).length ? JSON.stringify(d.files) : null);
  const editorReady = () => typeof window.examGetFiles === 'function';

  function waitForEditor(maxMs) {
    return new Promise((resolve) => {
      const start = Date.now();
      (function check() {
        if (editorReady()) return resolve(true);
        if (Date.now() - start > maxMs) return resolve(false);
        setTimeout(check, 200);
      })();
    });
  }

  function lockEditor() {
    waitForEditor(60000).then((ok) => { if (ok && typeof window.examLock === 'function') window.examLock(); });
  }

  // ---- Overlay (full-screen message box), built with textContent only ----
  function overlay(title, lines, buttons) {
    const box = $('exam-overlay-box');
    box.textContent = '';
    const h = document.createElement('h2');
    h.textContent = title;
    box.append(h);
    for (const line of lines || []) {
      const p = document.createElement('p');
      p.textContent = line;
      box.append(p);
    }
    if (buttons && buttons.length) {
      const row = document.createElement('div');
      row.className = 'exam-overlay-buttons';
      for (const b of buttons) {
        const el = document.createElement(b.href ? 'a' : 'button');
        el.textContent = b.label;
        el.className = b.primary ? 'primary' : '';
        if (b.href) el.href = b.href;
        if (b.onClick) el.addEventListener('click', b.onClick);
        row.append(el);
      }
      box.append(row);
    }
    $('exam-overlay').hidden = false;
  }
  const closeOverlay = () => { $('exam-overlay').hidden = true; };

  function backButton() {
    return session && session.returnUrl ? [{ label: 'Back to Moodle', href: session.returnUrl, primary: true }] : [];
  }

  // ---- Timer ----
  function format(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const two = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
  }

  function tick() {
    const left = session.deadline - serverNow();
    const timer = $('exam-timer');
    timer.textContent = format(left);
    timer.classList.toggle('warn', left <= 5 * 60 * 1000 && left > 60 * 1000);
    timer.classList.toggle('danger', left <= 60 * 1000);
    if (left <= 0 && !done) {
      clearInterval(timerId);
      timer.textContent = '00:00';
      submit(true);
    }
  }

  // ---- Autosave (only in this browser, so a reload does not lose work) ----
  function autosave() {
    if (done || !editorReady() || !session.autosaveKey) return;
    try { localStorage.setItem(session.autosaveKey, window.examGetFiles()); } catch (e) { /* storage blocked: ignore */ }
  }

  function restoreAutosave() {
    if (!session.autosaveKey) return;
    let saved = null;
    try { saved = localStorage.getItem(session.autosaveKey); } catch (e) { return; }
    if (!saved) return;
    waitForEditor(60000).then((ok) => {
      if (ok && typeof window.examSetFiles === 'function' && !done) window.examSetFiles(saved);
    });
  }

  function clearAutosave() {
    try { if (session.autosaveKey) localStorage.removeItem(session.autosaveKey); } catch (e) { /* ignore */ }
  }

  // ---- Submit ----
  function showSubmitted(info, files) {
    done = true;
    clearInterval(timerId);
    clearInterval(autosaveId);
    $('exam-submit').disabled = true;
    $('exam-submit').textContent = 'Submitted';
    $('exam-timer').classList.remove('warn', 'danger');
    lockEditor();
    const when = new Date(info.at).toLocaleTimeString();
    const lines = [
      `Your work was submitted at ${when}${info.auto ? ' (automatically, time was up)' : ''}.`,
      `${info.fileCount} file(s) received.`,
    ];
    if (info.inMoodle) lines.push(`Saved in Moodle${info.attempt ? ' (attempt ' + info.attempt + ')' : ''}. Your teacher can see it now.`);
    if (info.inGradebook) lines.push('Sent to Moodle Grades as a comment. Your teacher can see it now.');
    if (info.late) lines.push('It arrived just after the deadline (inside the grace period).');
    if (files) lines.push(files.map((f) => `${f.path} (${f.size} bytes)`).join(', '));
    lines.push('You can close this window now.');
    overlay('✔ Submitted', lines, backButton());
  }

  async function submit(auto) {
    if (submitting || done) return;
    submitting = true;
    const btn = $('exam-submit');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    closeOverlay();

    const firstTry = Date.now();
    for (;;) {
      let result = null;
      try {
        if (!(await waitForEditor(auto ? 5000 : 2000))) throw new Error('The editor is not loaded yet.');
        const files = JSON.parse(window.examGetFiles());
        autosave();
        const res = await fetch('/api/exam/submit', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files, auto: !!auto }),
        });
        result = { status: res.status, data: await res.json().catch(() => ({})) };
      } catch (e) {
        result = { status: 0, data: { error: e.message || String(e) } };
      }

      const { status, data } = result;
      if (status === 200 && data.ok) {
        submitting = false;
        clearAutosave();
        return showSubmitted(data.submitted, data.files);
      }
      if (data.error === 'already_submitted' && data.submitted) {
        submitting = false;
        return showSubmitted(data.submitted);
      }
      if (data.error === 'time_over') {
        submitting = false;
        done = true;
        lockEditor();
        return overlay('Time is over', ['The deadline has passed, so this exam can no longer be submitted.', 'Please tell your teacher.'], backButton());
      }
      if (data.error === 'no_session') {
        submitting = false;
        return overlay('Session expired', ['Please open the exam again from Moodle. Your code is saved in this browser.'], backButton());
      }

      // Network problem or server error: auto-submit keeps trying, manual submit lets the student retry
      if (auto && status === 0 && Date.now() - firstTry < RETRY_FOR_MS) {
        btn.textContent = 'Retrying…';
        await new Promise((r) => setTimeout(r, RETRY_MS));
        continue;
      }
      submitting = false;
      btn.disabled = false;
      btn.textContent = 'Submit';
      return overlay('Submit failed', [data.error || 'Unknown error.', 'Check your connection and press Submit again.'],
        [{ label: 'Try again', primary: true, onClick: () => submit(auto) }, { label: 'Close', onClick: closeOverlay }]);
    }
  }

  function askSubmit() {
    if (submitting || done) return;
    const left = session.deadline - serverNow();
    overlay('Submit your exam?', [
      `Time left: ${format(left)}.`,
      'After you submit, you cannot change your code anymore.',
    ], [
      { label: 'Submit now', primary: true, onClick: () => submit(false) },
      { label: 'Keep working', onClick: closeOverlay },
    ]);
  }

  // ---- Start ----
  async function init() {
    let res;
    let data = {};
    try {
      res = await fetch('/api/exam/session', { credentials: 'same-origin', cache: 'no-store' });
      data = await res.json().catch(() => ({}));
    } catch (e) {
      lockEditor();
      return overlay('Cannot reach the exam server', ['Check your connection and reload the page.']);
    }

    if (res.status === 401 || !data.ok) {
      lockEditor();
      return overlay('Open this exam from Moodle', [
        'This page only works when you open the exam activity in Moodle.',
        'Go back to your course and click the exam again.',
      ]);
    }

    session = data;
    clockOffset = data.serverNow - Date.now();
    $('exam-student').textContent = data.name;
    $('exam-bar').hidden = false;

    if (data.submitted) return showSubmitted(data.submitted);

    if (data.isTeacher) {
      $('exam-timer').textContent = 'Teacher preview';
      $('exam-submit').hidden = true;
      return;
    }

    // Already submitted in Moodle and the teacher does not allow a second attempt?
    const content = await contentPromise;
    if (content && content.adapter && content.attempts > 0 && !content.allowresubmit) {
      done = true;
      $('exam-submit').disabled = true;
      $('exam-submit').textContent = 'Submitted';
      lockEditor();
      return overlay('Already submitted', ['Moodle already has your answer for this exam.',
        'Your teacher has not allowed a second attempt.'], backButton());
    }

    restoreAutosave();
    $('exam-submit').disabled = false;
    $('exam-submit').addEventListener('click', askSubmit);
    tick();
    timerId = setInterval(tick, 500);
    autosaveId = setInterval(autosave, AUTOSAVE_MS);

    window.addEventListener('beforeunload', (e) => {
      if (!done) { autosave(); e.preventDefault(); e.returnValue = ''; }
    });
  }

  init();
})();
