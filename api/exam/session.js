// GET /api/exam/session
// The DartPad page calls this when it loads, to know who the student is and when time is up.
// No valid session cookie = the page was not opened from Moodle, so the page stays locked.
const { config, readSession, sendJson, adapterConfig } = require('../lti/_lib');

module.exports = (req, res) => {
  let cfg;
  try { cfg = config(); } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Use GET.' });

  const s = readSession(req, cfg.secret);
  if (!s) return sendJson(res, 401, { ok: false, error: 'no_session' });

  sendJson(res, 200, {
    ok: true,
    name: s.name,
    course: s.course,
    activity: s.activity,
    isTeacher: s.isTeacher,
    returnUrl: s.returnUrl,
    durationMin: s.durationMin,
    startedAt: s.startedAt,
    deadline: s.deadline,
    serverNow: Date.now(), // the page uses this to correct a wrong clock on the student's computer
    submitted: s.submitted || null,
    adapter: !!adapterConfig() && !s.noAdapter, // answers are saved in Moodle
    autosaveKey: 'exam-autosave:' + s.resourceLinkId + ':' + s.userId, // localStorage key, so a reload keeps the code
  });
};
