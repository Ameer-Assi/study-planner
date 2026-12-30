// Sign-in for the Claude connector: a small OAuth 2.1 server with one user (you) and one kind of
// client (Claude). You type the app key once on the page below; Claude gets its own tokens and
// never sees the key. Everything a phone's browser opens is under /api/, which the service
// worker leaves alone.
//
// Only hashes of codes and tokens are stored. Each row also carries a hash of APP_KEY, so
// changing the key in Cloudflare signs Claude out.

export const OAUTH_SCHEMA = 'CREATE TABLE IF NOT EXISTS oauth (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, json TEXT NOT NULL, app TEXT NOT NULL, expires INTEGER NOT NULL)';

export const MCP_PATH = '/api/mcp';
// The only places a sign-in may return to. With this fixed, clients don't need to be stored.
const CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
const CLIENT_ID = 'claude';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const CODE_TTL = 5 * MINUTE;
const ACCESS_TTL = DAY;
const REFRESH_TTL = 180 * DAY;
// A refresh token still works this long after it's replaced, in case the reply got lost
// or two refreshes crossed.
const REFRESH_GRACE = 2 * MINUTE;

const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...NO_STORE, ...headers } });
const oauthError = (error, description, status = 400) => json({ error, error_description: description }, status);

function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const sha = async (s) => b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const secret = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const appHash = (env) => sha(`app:${env.APP_KEY}`);

// Compares two strings without giving away where they differ.
export function sameKey(got, want) {
  if (!want || typeof got !== 'string' || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

async function issue(env, kind, data, ttl) {
  const value = secret();
  await env.DB.prepare('INSERT INTO oauth (hash, kind, json, app, expires) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha(value), kind, JSON.stringify(data), await appHash(env), Date.now() + ttl).run();
  return value;
}

export const resourceUrl = (url) => `${url.origin}${MCP_PATH}`;

export async function hasAccess(request, env) {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) return false;
  return !!(await env.DB.prepare("SELECT 1 FROM oauth WHERE hash = ? AND kind = 'access' AND app = ? AND expires > ?")
    .bind(await sha(token), await appHash(env), Date.now()).first());
}
export const needsSignIn = (url) => json({ error: 'Sign in first' }, 401, {
  'WWW-Authenticate': `Bearer resource_metadata="${url.origin}/.well-known/oauth-protected-resource${MCP_PATH}"`,
});

// ---------- Discovery ----------
// Returns null for a path that isn't one of the discovery documents.
export function discovery(url) {
  if (url.pathname === '/.well-known/oauth-protected-resource' || url.pathname === `/.well-known/oauth-protected-resource${MCP_PATH}`) {
    return json({ resource: resourceUrl(url), authorization_servers: [url.origin], bearer_methods_supported: ['header'], resource_name: 'Study planner' });
  }
  if (url.pathname === '/.well-known/oauth-authorization-server') {
    return json({
      issuer: url.origin,
      authorization_endpoint: `${url.origin}/api/oauth/authorize`,
      token_endpoint: `${url.origin}/api/oauth/token`,
      registration_endpoint: `${url.origin}/api/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
    });
  }
  return null;
}

// ---------- Registration ----------
async function register(request) {
  const body = await request.json().catch(() => null);
  const uris = body?.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || !uris.every((u) => CALLBACKS.includes(u))) return oauthError('invalid_redirect_uri', 'Only Claude can connect to this planner');
  return json({
    client_id: CLIENT_ID,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: typeof body.client_name === 'string' ? body.client_name.slice(0, 100) : 'Claude',
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, 201);
}

// ---------- The sign-in page ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FIELDS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

function page(body, status = 200) {
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Connect Claude to your study planner</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; font: 16px/1.5 system-ui, sans-serif; }
  main { width: min(26rem, calc(100vw - 3rem)); padding: 2rem 0; }
  h1 { font-size: 1.4rem; line-height: 1.25; margin: 0 0 .75rem; }
  ul { padding-left: 1.2rem; }
  label { display: block; font-weight: 600; margin: 1.5rem 0 .35rem; }
  input { box-sizing: border-box; width: 100%; font: inherit; padding: .7rem .8rem; border: 1px solid GrayText; border-radius: .6rem; background: Field; color: FieldText; }
  button { width: 100%; margin-top: 1rem; font: inherit; font-weight: 600; padding: .8rem; border: 0; border-radius: .6rem; background: CanvasText; color: Canvas; }
  .err { color: light-dark(#b3261e, #ffb4ab); font-weight: 600; }
  .small { font-size: .875rem; opacity: .75; }
</style></head><body><main>${body}</main></body></html>`, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8', ...NO_STORE,
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    },
  });
}

function signInPage(params, error) {
  return page(`<h1>Connect Claude to your study planner</h1>
    <p>Claude will be able to:</p>
    <ul><li>see your goals, homework and classes</li><li>tick goals and homework questions</li><li>add goals, move them, or remove them</li><li>add homework, put it on days, and change its due date</li></ul>
    <form method="post" action="/api/oauth/authorize">
      ${FIELDS.map((k) => (params.get(k) == null ? '' : `<input type="hidden" name="${k}" value="${esc(params.get(k))}">`)).join('')}
      <label for="key">Your app key</label>
      <input id="key" name="key" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required autofocus>
      ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
      <button>Connect</button>
    </form>
    <p class="small">This is the APP_KEY you saved when you set up the planner. After this you go back to ${esc(new URL(params.get('redirect_uri')).hostname)}. To disconnect Claude later, remove the connector in Claude, or change APP_KEY in Cloudflare.</p>`, error ? 401 : 200);
}

// What's wrong with a sign-in request, or null.
function badRequest(params, url) {
  if (params.get('client_id') !== CLIENT_ID || !CALLBACKS.includes(params.get('redirect_uri'))) return 'This sign-in link isn’t from Claude.';
  if (params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(params.get('code_challenge') || '')) return 'This sign-in link is incomplete. Start again from Claude.';
  const resource = params.get('resource');
  if (resource && resource.replace(/\/$/, '') !== resourceUrl(url)) return 'This sign-in link is for a different address. Start again from Claude.';
  return null;
}

async function authorize(request, env, url) {
  const params = request.method === 'POST' ? new URLSearchParams(await request.text()) : url.searchParams;
  const bad = badRequest(params, url);
  if (bad) return page(`<h1>Can’t connect</h1><p>${esc(bad)}</p>`, 400);
  if (request.method !== 'POST') return signInPage(params);
  if (!sameKey((params.get('key') || '').trim(), env.APP_KEY)) return signInPage(params, 'That key doesn’t match. Check it and try again.');

  const code = await issue(env, 'code', { redirect: params.get('redirect_uri'), challenge: params.get('code_challenge') }, CODE_TTL);
  const back = new URL(params.get('redirect_uri'));
  back.searchParams.set('code', code);
  if (params.get('state') != null) back.searchParams.set('state', params.get('state'));
  return new Response(null, { status: 302, headers: { Location: back.href, 'Referrer-Policy': 'no-referrer', ...NO_STORE } });
}

// ---------- Tokens ----------
async function tokens(env) {
  const [access, refresh] = await Promise.all([issue(env, 'access', {}, ACCESS_TTL), issue(env, 'refresh', {}, REFRESH_TTL)]);
  return json({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL / 1000, refresh_token: refresh });
}

async function token(request, env) {
  const form = new URLSearchParams(await request.text());
  const now = Date.now();
  const app = await appHash(env);
  await env.DB.prepare('DELETE FROM oauth WHERE expires <= ?').bind(now).run();
  if (form.get('client_id') && form.get('client_id') !== CLIENT_ID) return oauthError('invalid_client', 'Unknown client', 401);

  if (form.get('grant_type') === 'authorization_code') {
    // Deleted as it's read, so a code works once.
    const row = await env.DB.prepare("DELETE FROM oauth WHERE hash = ? AND kind = 'code' RETURNING json, app").bind(await sha(form.get('code') || '')).first();
    const data = row && row.app === app ? JSON.parse(row.json) : null;
    if (!data || data.redirect !== form.get('redirect_uri') || (await sha(form.get('code_verifier') || '')) !== data.challenge) return oauthError('invalid_grant', 'The sign-in code is wrong or has expired');
    return tokens(env);
  }
  if (form.get('grant_type') === 'refresh_token') {
    const row = await env.DB.prepare("UPDATE oauth SET expires = MIN(expires, ?1) WHERE hash = ?2 AND kind = 'refresh' AND app = ?3 RETURNING hash")
      .bind(now + REFRESH_GRACE, await sha(form.get('refresh_token') || ''), app).first();
    if (!row) return oauthError('invalid_grant', 'Sign in again');
    return tokens(env);
  }
  return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token');
}

export async function handleOAuth(request, env, url) {
  const { method } = request;
  if (url.pathname === '/api/oauth/register' && method === 'POST') return register(request);
  if (url.pathname === '/api/oauth/authorize' && (method === 'GET' || method === 'POST')) return authorize(request, env, url);
  if (url.pathname === '/api/oauth/token' && method === 'POST') return token(request, env);
  return json({ error: 'Not found' }, 404);
}
