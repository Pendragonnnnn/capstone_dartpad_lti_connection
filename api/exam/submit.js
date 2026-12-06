// POST /api/exam/submit   body: { "files": { "lib/main.dart": "...", ... }, "auto": false }
// Checks the exam session and the deadline on the server, then:
//  - with the Moodle Adapter (MOODLE_URL + MOODLE_WS_TOKEN set): saves the files in Moodle
//    ("Web exam submissions", teacher can view + download all as zip);
//  - without it: only returns a signed receipt (student, activity, time, SHA-256 of every file).
const { crypto, config, sign, readSession, sessionCookieHeader, sendJson, GRACE_MS,
  adapterConfig, callAdapter, isId, agsReady, postScoreComment } = require('../lti/_lib');

const MAX_FILES = 50;
const MAX_TOTAL_BYTES = 500 * 1024;

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function readBody(req) {
  let body = req.body;
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  return body && typeof body === 'object' ? body : null;
}

module.exports = async (req, res) => {
  let cfg;
  try { cfg = config(); } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST.' });

  // Only our own page may submit (blocks other websites posting with the student's cookie)
  let sameSite = false;
  try { sameSite = new URL(req.headers.origin).host === req.headers.host; } catch { sameSite = false; }
  if (!sameSite) return sendJson(res, 403, { ok: false, error: 'Submit must come from the exam page.' });

  const s = readSession(req, cfg.secret);
  if (!s) return sendJson(res, 401, { ok: false, error: 'no_session' });
  if (s.isTeacher) return sendJson(res, 403, { ok: false, error: 'Teacher preview cannot submit.' });
  if (s.submitted) return sendJson(res, 409, { ok: false, error: 'already_submitted', submitted: s.submitted });

  const now = Date.now();
  if (now > s.deadline + GRACE_MS) {
    return sendJson(res, 403, { ok: false, error: 'time_over', deadline: s.deadline });
  }

  // Check the files
  const body = readBody(req);
  const files = body && body.files;
  if (!files || typeof files !== 'object' || Array.isArray(files)) {
    return sendJson(res, 400, { ok: false, error: 'Body must be { "files": { "path": "content" } }.' });
  }
  const paths = Object.keys(files).sort();
  if (paths.length === 0 || paths.length > MAX_FILES) {
    return sendJson(res, 400, { ok: false, error: `Send between 1 and ${MAX_FILES} files.` });
  }
  let total = 0;
  const list = [];
  for (const path of paths) {
    const content = files[path];
    if (typeof content !== 'string' || !/^[\w.\-/]{1,200}$/.test(path) || path.includes('..')) {
      return sendJson(res, 400, { ok: false, error: 'Bad file: ' + path.slice(0, 80) });
    }
    const size = Buffer.byteLength(content, 'utf8');
    total += size;
    list.push({ path, size, sha256: sha256(content) });
  }
  if (total > MAX_TOTAL_BYTES) return sendJson(res, 413, { ok: false, error: 'Files are too big (max 500 KB).' });

  // Signed receipt (the Moodle adapter will verify this later)
  const receiptData = {
    v: 1,
    iss: s.iss,
    userId: s.userId,
    resourceLinkId: s.resourceLinkId,
    courseId: s.courseId,
    startedAt: s.startedAt,
    deadline: s.deadline,
    submittedAt: now,
    late: now > s.deadline,  // inside the grace period
    auto: !!(body && body.auto), // true = sent by the timer, not the student
    files: list,
    hash: sha256(list.map((f) => f.path + ':' + f.sha256).join('\n')),
  };
  const receipt = sign(receiptData, cfg.secret);

  // Save the answer in Moodle through the Adapter. If that fails, the session is NOT marked
  // as submitted, so the student can press Submit again (the code stays in the editor).
  let saved = null;
  if (!s.noAdapter && adapterConfig() && isId(s.userId) && isId(s.courseId) && isId(s.resourceLinkId)) {
    try {
      const r = await callAdapter('local_examconnect_submit', {
        userid: s.userId,
        courseid: s.courseId,
        resourcelinkid: s.resourceLinkId,
        examtitle: s.activity || 'Exam',
        payload: JSON.stringify(paths.map((path) => ({ name: path, content: files[path] }))),
      }, 15000);
      saved = { id: r.id, attempt: r.attempt };
    } catch (e) {
      if (e.code === 'err_alreadysubmitted') {
        return sendJson(res, 409, { ok: false, error: 'already_submitted',
          submitted: { at: now, fileCount: list.length, inMoodle: true } });
      }
      return sendJson(res, 502, { ok: false, error: 'Could not save in Moodle: ' + e.message });
    }
  }

  // LTI only (no Adapter used): send the answer to Moodle Grades as a comment (AGS), if this
  // activity accepts grades and LTI_PRIVATE_KEY is set. If that fails, nothing is marked as
  // submitted, so the student can press Submit again.
  let inGradebook = false;
  if (!saved && agsReady(s)) {
    try {
      await postScoreComment(s, files, now);
      inGradebook = true;
    } catch (e) {
      return sendJson(res, 502, { ok: false, error: 'Could not send to Moodle Grades: ' + e.message });
    }
  }

  // Mark the session as submitted, so it cannot be submitted twice
  const submitted = { at: now, auto: receiptData.auto, late: receiptData.late, fileCount: list.length, hash: receiptData.hash,
    attempt: saved ? saved.attempt : 0, inMoodle: !!saved, inGradebook };
  res.setHeader('Set-Cookie', sessionCookieHeader(Object.assign({}, s, { submitted }), cfg.secret));

  sendJson(res, 200, { ok: true, submitted, files: list, receipt, returnUrl: s.returnUrl });
};
