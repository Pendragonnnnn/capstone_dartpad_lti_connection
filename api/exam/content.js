// GET /api/exam/content
// The exam the teacher set up in Moodle ("Exam files and tests"), read from the Moodle Adapter.
// The page loads these starter files into DartPad instead of the demo files.
// Answer: { ok, adapter, configured, files: {path: content}, attempts, allowresubmit }
//   adapter:false = MOODLE_URL / MOODLE_WS_TOKEN not set (or ids not from Moodle) -> keep demo files.
const { config, readSession, sendJson, adapterConfig, callAdapter, isId } = require('../lti/_lib');

module.exports = async (req, res) => {
  let cfg;
  try { cfg = config(); } catch (e) { return sendJson(res, 500, { ok: false, error: e.message }); }
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Use GET.' });

  const s = readSession(req, cfg.secret);
  if (!s) return sendJson(res, 401, { ok: false, error: 'no_session' });

  if (s.noAdapter || !adapterConfig() || !isId(s.userId) || !isId(s.courseId) || !isId(s.resourceLinkId)) {
    return sendJson(res, 200, { ok: true, adapter: false });
  }

  try {
    const exam = await callAdapter('local_examconnect_get_exam',
      { courseid: s.courseId, resourcelinkid: s.resourceLinkId, userid: s.userId });
    const files = {};
    for (const f of exam.files || []) files[f.name] = f.content;
    sendJson(res, 200, {
      ok: true,
      adapter: true,
      configured: !!exam.configured,
      files,
      attempts: exam.attempts || 0,
      allowresubmit: !!exam.allowresubmit,
    });
  } catch (e) {
    // The exam still opens (with the demo files); the page shows the reason in the console.
    sendJson(res, 502, { ok: false, adapter: true, error: e.code, message: e.message });
  }
};
