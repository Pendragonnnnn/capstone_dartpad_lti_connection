// STEP 2 of the launch ("Tool URL" and "Redirection URI").
// Moodle posts a signed id_token here. We check everything, then open DartPad.
const { config, params, getCookie, unsign, verifyIdToken, esc, sendHtml, errorPage } = require('./_lib');

const C = 'https://purl.imsglobal.org/spec/lti/claim/';

module.exports = (req, res) => {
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

  // Use the cookie only once
  res.setHeader('Set-Cookie', 'lti_state=; Path=/api/lti; Max-Age=0; HttpOnly; Secure; SameSite=None');

  // 4. All good: show who launched, then open DartPad
  const roles = (t[C + 'roles'] || []).map((r) => r.split('#').pop()).filter((r, i, a) => a.indexOf(r) === i);
  const name = t.name || [t.given_name, t.family_name].filter(Boolean).join(' ') || '(name not shared)';
  const course = (t[C + 'context'] || {}).title || '';
  const activity = (t[C + 'resource_link'] || {}).title || '';
  const info = { name, roles: roles.join(', '), course, activity };

  sendHtml(res, 200, `<!doctype html><html><head><meta charset="utf-8"><title>Launched from Moodle</title>
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:system-ui;padding:2rem;max-width:640px">
<h2 style="color:#1a7f37">✔ Launched from Moodle (verified)</h2>
<p><b>Student:</b> ${esc(info.name)}<br><b>Role:</b> ${esc(info.roles)}<br>
<b>Course:</b> ${esc(info.course)}<br><b>Activity:</b> ${esc(info.activity)}</p>
<p><a id="go" href="${esc(cfg.appUrl)}" style="display:inline-block;padding:.6rem 1.2rem;background:#0b5cad;color:#fff;border-radius:6px;text-decoration:none">Open DartPad</a></p>
<script>
  try { sessionStorage.setItem('lti_user', ${JSON.stringify(JSON.stringify(info)).replace(/</g, '\\u003c')}); } catch (e) {}
  setTimeout(function () { location.href = document.getElementById('go').href; }, 2500);
</script></body></html>`);
};
