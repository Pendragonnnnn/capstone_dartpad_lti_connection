// STEP 1 of the launch. Moodle sends the browser here first ("Initiate login URL").
// We create a random state + nonce, keep them in a signed cookie,
// then send the browser back to Moodle's login page (auth.php).
const { crypto, config, params, b64u, sign, errorPage } = require('./_lib');

module.exports = (req, res) => {
  let cfg;
  try { cfg = config(); } catch (e) { return errorPage(res, e.message); }
  const p = params(req);

  if (!p.iss || !p.login_hint) return errorPage(res, 'Missing iss or login_hint from Moodle.');
  if (p.client_id && p.client_id !== cfg.clientId) return errorPage(res, 'Unknown client_id.');

  const iss = String(p.iss).replace(/\/+$/, '');   // Moodle's address, e.g. http://192.168.1.11
  const state = b64u(crypto.randomBytes(24));
  const nonce = b64u(crypto.randomBytes(24));
  const redirectUri = 'https://' + req.headers.host + '/api/lti/launch';

  // Remember state, nonce and issuer for 10 minutes (signed, so nobody can change them)
  const cookie = sign({ state, nonce, iss, exp: Date.now() + 10 * 60 * 1000 }, cfg.secret);
  res.setHeader('Set-Cookie', `lti_state=${encodeURIComponent(cookie)}; Path=/api/lti; Max-Age=600; HttpOnly; Secure; SameSite=None`);

  // Moodle's OIDC login endpoint is always <wwwroot>/mod/lti/auth.php,
  // so when the laptop IP changes nothing here needs to change.
  const auth = new URL(iss + '/mod/lti/auth.php');
  const q = {
    scope: 'openid', response_type: 'id_token', response_mode: 'form_post', prompt: 'none',
    client_id: cfg.clientId, redirect_uri: redirectUri, login_hint: p.login_hint,
    state, nonce,
  };
  if (p.lti_message_hint) q.lti_message_hint = p.lti_message_hint;
  for (const [k, v] of Object.entries(q)) auth.searchParams.set(k, v);

  res.statusCode = 302;
  res.setHeader('Location', auth.toString());
  res.end();
};
