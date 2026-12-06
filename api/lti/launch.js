// STEP 2 of the launch ("Tool URL" and "Redirection URI").
// Moodle posts a signed id_token here. We check everything, then open DartPad.
const { config, params, getCookie, unsign, verifyIdToken, esc, sendHtml, errorPage, examDuration, sessionCookieHeader,
  adapterConfig, callAdapter, isId, AGS_CLAIM, SCORE_SCOPE } = require('./_lib');

const C = 'https://purl.imsglobal.org/spec/lti/claim/';

module.exports = async (req, res) => {
  let cfg;
  try { cfg = config(); } catch (e) { return errorPage(res, e.message); }
  if (req.method !== 'POST') return errorPage(res, 'Open this activity from Moodle.');

  const p = params(req);
  const saved = unsign(getCookie(req, 'lti_state'), cfg.secret);

  // 1. State: must match what login.js stored (stops forged / replayed launches)
  if (!saved) return errorPage(res, 'Login cookie missing. Set the launch container to "New window" in Moodle.');
  if (saved.exp < Date.now()) return errorPage(res, 'Login took too long, please try again.');
  if (!p.state || p.state !== saved.state) return errorPage(res, 'State does not match.');

  // 2. Signature: id_token must be signed by our Moodle (key from MOODLE_JWKS)
  let t;
  try { t = verifyIdToken(p.id_token, cfg.jwks); } catch (e) { return errorPage(res, e.message); }

  // 3. The claims inside the token
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(t.aud) ? t.aud : [t.aud];
  if (String(t.iss).replace(/\/+$/, '') !== saved.iss) return errorPage(res, 'Token is from a different Moodle.');
  if (!aud.includes(cfg.clientId)) return errorPage(res, 'Token is not for this tool (client ID).');
  if (!t.exp || t.exp < now - 60) return errorPage(res, 'Token has expired.');
  if (t.nonce !== saved.nonce) return errorPage(res, 'Nonce does not match.');
  if (cfg.deploymentId && t[C + 'deployment_id'] !== cfg.deploymentId) return errorPage(res, 'Wrong deployment ID.');
  if (t[C + 'version'] !== '1.3.0') return errorPage(res, 'Not an LTI 1.3 launch.');
  if (t[C + 'message_type'] !== 'LtiResourceLinkRequest') return errorPage(res, 'Unsupported LTI message type.');

  // 4. All good: read who launched and which activity
  const roles = (t[C + 'roles'] || []).map((r) => r.split('#').pop()).filter((r, i, a) => a.indexOf(r) === i);
  const name = t.name || [t.given_name, t.family_name].filter(Boolean).join(' ') || '(name not shared)';
  const context = t[C + 'context'] || {};
  const link = t[C + 'resource_link'] || {};
  const course = context.title || '';
  const activity = link.title || '';
  const info = { name, roles: roles.join(', '), course, activity };

  if (!t.sub || !link.id) return errorPage(res, 'Moodle did not send the user ID or activity ID.');

  // 5. Start the exam session: who, which activity, and the deadline.
  // Opening the activity again from Moodle starts a new session (timer restarts).
  const cut = (s) => String(s || '').slice(0, 200);
  const isTeacher = roles.some((r) => /Instructor|Administrator|ContentDeveloper/i.test(r));
  let durationMin = examDuration(t[C + 'custom']);

  // 5b. Ask the Moodle Adapter for this exam (if MOODLE_URL + MOODLE_WS_TOKEN are set).
  // A duration the teacher set on "Exam files and tests" wins over the LTI custom parameter.
  let adapterNote = '';
  // Moodle custom parameter "adapter=off" = LTI only for this activity (no starter files, answers not saved in Moodle).
  const noAdapter = String((t[C + 'custom'] || {}).adapter || '').toLowerCase() === 'off';
  // LTI grade service (AGS): Moodle sends a grade column ("line item") when the activity accepts grades.
  const ags = t[AGS_CLAIM] || {};
  const agsScopes = Array.isArray(ags.scope) ? ags.scope : [];
  const agsLineitem = ags.lineitem && (agsScopes.length === 0 || agsScopes.includes(SCORE_SCOPE)) ? String(ags.lineitem) : '';
  if (noAdapter) adapterNote = agsLineitem
    ? 'LTI only (adapter=off): demo files, the answer goes to Moodle Grades as a comment'
    : 'LTI only (adapter=off): demo files, answers are not saved in Moodle';
  if (!noAdapter && adapterConfig() && isId(t.sub) && isId(context.id) && isId(link.id)) {
    try {
      const exam = await callAdapter('local_examconnect_get_exam',
        { courseid: context.id, resourcelinkid: link.id, userid: t.sub }, 5000);
      if (exam.configured && exam.duration > 0 && exam.duration <= 600) durationMin = exam.duration;
      adapterNote = exam.configured
        ? `Exam set up in Moodle: ${exam.files.length} starter file(s)`
        : 'No starter files set up in Moodle for this activity (demo files are used)';
    } catch (e) {
      adapterNote = e.code === 'err_noexam' ? 'This activity is not an exam in the Adapter' : 'Moodle Adapter not reachable: ' + e.message;
    }
  }
  const startedAt = Date.now();
  const session = {
    v: 1,
    iss: saved.iss,
    userId: cut(t.sub),
    resourceLinkId: cut(link.id),
    courseId: cut(context.id),
    name: cut(name),
    course: cut(course),
    activity: cut(activity),
    isTeacher,
    returnUrl: cut((t[C + 'launch_presentation'] || {}).return_url),
    durationMin,
    noAdapter,
    agsLineitem: agsLineitem.slice(0, 500),
    startedAt,
    deadline: startedAt + durationMin * 60 * 1000,
  };

  res.setHeader('Set-Cookie', [
    'lti_state=; Path=/api/lti; Max-Age=0; HttpOnly; Secure; SameSite=None', // use the login cookie only once
    sessionCookieHeader(session, cfg.secret),
  ]);

  sendHtml(res, 200, `<!doctype html><html><head><meta charset="utf-8"><title>Launched from Moodle</title>
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:system-ui;padding:2rem;max-width:640px">
<h2 style="color:#1a7f37">✔ Launched from Moodle (verified)</h2>
<p><b>Student:</b> ${esc(info.name)}<br><b>Role:</b> ${esc(info.roles)}<br>
<b>Course:</b> ${esc(info.course)}<br><b>Activity:</b> ${esc(info.activity)}<br>
<b>Time:</b> ${isTeacher ? 'Teacher preview (no timer)' : esc(durationMin) + ' minutes, starting now'}${adapterNote ? '<br><b>Moodle:</b> ' + esc(adapterNote) : ''}</p>
<p><a id="go" href="${esc(cfg.appUrl)}" style="display:inline-block;padding:.6rem 1.2rem;background:#0b5cad;color:#fff;border-radius:6px;text-decoration:none">Open DartPad</a></p>
<script>
  try { sessionStorage.setItem('lti_user', ${JSON.stringify(JSON.stringify(info)).replace(/</g, '\\u003c')}); } catch (e) {}
  setTimeout(function () { location.href = document.getElementById('go').href; }, 2500);
</script></body></html>`);
};
