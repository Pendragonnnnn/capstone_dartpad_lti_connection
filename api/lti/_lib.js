// Shared helpers for the LTI 1.3 launch. No npm packages needed (Node's built-in crypto only).
// Vercel does not turn this file into a URL because its name starts with "_".
const crypto = require('crypto');

// ---- Settings (read from Vercel Environment Variables, never written in the code) ----
function config() {
  const clientId = process.env.LTI_CLIENT_ID;        // Client ID that Moodle created for this tool
  const moodleJwks = process.env.MOODLE_JWKS;         // JSON copied from <moodle>/mod/lti/certs.php
  const secret = process.env.LTI_SECRET;              // long random text, used to sign our cookie
  const deploymentId = process.env.LTI_DEPLOYMENT_ID || ''; // optional, usually "1"
  const appUrl = process.env.DARTPAD_URL || '/';      // page to open after a good launch
  if (!clientId || !moodleJwks || !secret) {
    throw new Error('Missing env vars: LTI_CLIENT_ID, MOODLE_JWKS and LTI_SECRET are required');
  }
  return { clientId, jwks: JSON.parse(moodleJwks), secret, deploymentId, appUrl };
}

// ---- Read request parameters (Moodle may use GET or POST form) ----
function params(req) {
  let body = req.body || {};
  if (typeof body === 'string') body = Object.fromEntries(new URLSearchParams(body));
  return Object.assign({}, req.query || {}, body);
}

function getCookie(req, name) {
  if (req.cookies && req.cookies[name]) return req.cookies[name];
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// ---- base64url helpers ----
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const fromB64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

// ---- Our own small signed cookie (state + nonce + issuer), signed with LTI_SECRET ----
function sign(data, secret) {
  const payload = b64u(JSON.stringify(data));
  const mac = b64u(crypto.createHmac('sha256', secret).update(payload).digest());
  return payload + '.' + mac;
}
function unsign(value, secret) {
  if (!value || value.indexOf('.') < 0) return null;
  const [payload, mac] = value.split('.');
  const expected = b64u(crypto.createHmac('sha256', secret).update(payload).digest());
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  try { return JSON.parse(fromB64u(payload).toString()); } catch { return null; }
}

// ---- Check Moodle's signed id_token (a JWT signed with RS256) ----
function verifyIdToken(token, jwks) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) throw new Error('id_token is not a JWT');
  const header = JSON.parse(fromB64u(parts[0]).toString());
  const claims = JSON.parse(fromB64u(parts[1]).toString());
  if (header.alg !== 'RS256') throw new Error('Unexpected algorithm ' + header.alg);
  const keys = (jwks && jwks.keys) || [];
  const jwk = keys.find((k) => k.kid === header.kid) || (keys.length === 1 ? keys[0] : null);
  if (!jwk) throw new Error('No Moodle key matches kid ' + header.kid + ' (update MOODLE_JWKS)');
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), publicKey, fromB64u(parts[2]));
  if (!ok) throw new Error('Signature is not valid (not signed by this Moodle)');
  return claims;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function sendHtml(res, status, html) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}
function errorPage(res, message) {
  sendHtml(res, 401, `<!doctype html><meta charset="utf-8"><title>Launch refused</title>
<body style="font-family:system-ui;padding:2rem"><h2>✖ LTI launch refused</h2><p>${esc(message)}</p>
<p>Please go back to Moodle and open the activity again.</p></body>`);
}

// ---- Exam session (set by launch.js, read by /api/exam/*) ----
// A signed cookie that says: this browser was launched from Moodle as student X
// for activity Y, started at T, and must submit before the deadline.
// It is signed with LTI_SECRET, so the student cannot change the deadline.
const SESSION_COOKIE = 'exam_session';
const GRACE_MS = 60 * 1000; // late submits up to 60 s after the deadline are still accepted (slow network / auto-submit)

// Minutes for the exam: Moodle custom parameter "duration=60" first,
// then the EXAM_DURATION_MIN env var, then 60.
function examDuration(custom) {
  const fromMoodle = parseInt((custom || {}).duration, 10);
  if (fromMoodle >= 1 && fromMoodle <= 600) return fromMoodle;
  const fromEnv = parseInt(process.env.EXAM_DURATION_MIN, 10);
  if (fromEnv >= 1 && fromEnv <= 600) return fromEnv;
  return 60;
}

function sessionCookieHeader(session, secret) {
  const maxAge = Math.max(60, Math.ceil((session.deadline + GRACE_MS - Date.now()) / 1000) + 2 * 3600);
  return `${SESSION_COOKIE}=${encodeURIComponent(sign(session, secret))}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None`;
}

function readSession(req, secret) {
  const s = unsign(getCookie(req, SESSION_COOKIE), secret);
  if (!s || s.v !== 1 || !s.userId || !s.resourceLinkId) return null;
  return s;
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

// ---- Moodle Adapter (local_examconnect) ----
// The website server talks to the Adapter through Moodle's web service (REST) with the bot's token.
// Env vars: MOODLE_URL (public https address of Moodle, e.g. https://xxx.ngrok-free.dev)
//           MOODLE_WS_TOKEN (token of the bot user examconnect_bot for the "ExamConnect" service)
// Without them, the website works as before: demo files, Submit only gives a receipt.
function adapterConfig() {
  const url = (process.env.MOODLE_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.MOODLE_WS_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

class AdapterError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Call one Adapter function. Returns its JSON answer, or throws AdapterError(code, message).
async function callAdapter(fn, args, timeoutMs = 8000) {
  const a = adapterConfig();
  if (!a) throw new AdapterError('not_configured', 'MOODLE_URL / MOODLE_WS_TOKEN not set');
  const body = new URLSearchParams({ wstoken: a.token, wsfunction: fn, moodlewsrestformat: 'json' });
  for (const [k, v] of Object.entries(args || {})) body.set(k, String(v));
  let res;
  try {
    res = await fetch(a.url + '/webservice/rest/server.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'ngrok-skip-browser-warning': '1' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new AdapterError('unreachable', 'Moodle cannot be reached (is the laptop, Docker and ngrok on?)');
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new AdapterError('bad_reply', 'Moodle did not answer with JSON (HTTP ' + res.status + ')'); }
  if (data && data.exception) throw new AdapterError(data.errorcode || 'moodle_error', data.message || 'Moodle error');
  return data;
}

// Moodle ids from the LTI launch are numbers ("7"); the Adapter needs them as numbers.
const isId = (v) => /^[0-9]{1,18}$/.test(String(v || ''));

// ---- LTI grade service (AGS): send the answer back as a grade comment ----
// Used for "LTI only" exams (adapter=off): the code goes to Moodle Grades → User report → Feedback.
// Needs the env var LTI_PRIVATE_KEY (the tool's own RSA private key, PEM). Its public half is
// published at /api/lti/jwks, so Moodle can check the tool's signed token request.
const SCORE_SCOPE = 'https://purl.imsglobal.org/spec/lti-ags/scope/score';
const AGS_CLAIM = 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint';

function toolKey() {
  const pem = (process.env.LTI_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  if (!pem) return null;
  let privateKey;
  try { privateKey = crypto.createPrivateKey(pem); } catch (e) { return null; }
  const jwk = crypto.createPublicKey(privateKey).export({ format: 'jwk' });
  const kid = crypto.createHash('sha256').update(jwk.n).digest('hex').slice(0, 16);
  return { privateKey, kid, publicJwk: { kty: 'RSA', alg: 'RS256', use: 'sig', kid, n: jwk.n, e: jwk.e } };
}

function signJwt(payload, key) {
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: key.kid }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), key.privateKey);
  return head + '.' + body + '.' + b64u(sig);
}

// Moodle's address for server calls: MOODLE_URL if set (the public https one), else the launch issuer.
function moodleBase(iss) {
  const fromEnv = (process.env.MOODLE_URL || '').trim().replace(/\/+$/, '');
  return fromEnv || String(iss || '').replace(/\/+$/, '');
}

// Same path, but on the public Moodle address (a launch from http://IP gives URLs Vercel can't reach).
function onPublicMoodle(url, iss) {
  const base = moodleBase(iss);
  try {
    const u = new URL(url);
    const b = new URL(base);
    u.protocol = b.protocol; u.host = b.host;
    return u.toString();
  } catch (e) { return url; }
}

const agsReady = (s) => !!(s && s.agsLineitem && toolKey());

async function postScoreComment(s, files, submittedAt) {
  const key = toolKey();
  if (!key) throw new AdapterError('no_key', 'LTI_PRIVATE_KEY is not set');
  const cfg = config();
  const tokenUrl = moodleBase(s.iss) + '/mod/lti/token.php';
  const now = Math.floor(Date.now() / 1000);
  const assertion = signJwt({ iss: cfg.clientId, sub: cfg.clientId, aud: tokenUrl, iat: now, exp: now + 300,
    jti: crypto.randomBytes(16).toString('hex') }, key);
  const common = { 'ngrok-skip-browser-warning': '1' };
  let res;
  try {
    res = await fetch(tokenUrl, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, common),
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
        scope: SCORE_SCOPE,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) { throw new AdapterError('unreachable', 'Moodle cannot be reached for the grade service'); }
  if (!res.ok) throw new AdapterError('token_refused', 'Moodle refused the grade service token (' + res.status + '): ' + (await res.text()).slice(0, 200));
  const token = (await res.json()).access_token;

  let text = Object.keys(files).sort().map((p) => '===== ' + p + ' =====\n' + files[p]).join('\n\n');
  if (text.length > 60000) text = text.slice(0, 60000) + '\n\n[truncated: answer too long for the LMS comment field]';
  const u = new URL(onPublicMoodle(s.agsLineitem, s.iss));
  u.pathname = u.pathname.replace(/\/?$/, '/scores');
  const score = { userId: s.userId, activityProgress: 'Submitted', gradingProgress: 'PendingManual',
    timestamp: new Date(submittedAt).toISOString(), comment: text };
  const send = (body) => fetch(u.toString(), {
    method: 'POST',
    headers: Object.assign({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/vnd.ims.lis.v1.score+json' }, common),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  try {
    res = await send(score);
    if (res.status === 409) { // same timestamp as an earlier score: try once more, a bit later
      await new Promise((r) => setTimeout(r, 1100));
      res = await send(Object.assign({}, score, { timestamp: new Date().toISOString() }));
    }
  } catch (e) { throw new AdapterError('unreachable', 'Moodle cannot be reached for the grade service'); }
  if (!res.ok) throw new AdapterError('score_refused', 'Moodle refused the grade comment (' + res.status + '): ' + (await res.text()).slice(0, 200));
}

module.exports = {
  toolKey, agsReady, postScoreComment, AGS_CLAIM, SCORE_SCOPE,
  adapterConfig, callAdapter, AdapterError, isId,
  crypto, config, params, getCookie, b64u, sign, unsign, verifyIdToken, esc, sendHtml, errorPage,
  GRACE_MS, examDuration, sessionCookieHeader, readSession, sendJson,
};
