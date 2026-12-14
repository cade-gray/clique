import { createHash, timingSafeEqual } from 'node:crypto';

// Sign-in through login.cadegray.dev, the single sign-on for everything under cadegray.dev.
//
// Clique keeps no accounts, passwords or sessions. login.cadegray.dev has admin-site-api set
// the HttpOnly cg_session cookie on .cadegray.dev, so the browser sends it here too. This
// module asks admin-site-api's GET /me who the token belongs to, and lets through only users
// with is_admin set: anyone can make a regular account with Google, so "signed in" alone is
// not a reason to see the board.
//
// Two credentials are accepted, the same as wishlist-api:
//   - the cg_session cookie, for the browser. A write must also echo the cg_csrf cookie in
//     X-CSRF-Token (double submit), since the browser attaches the cookie to any request,
//     including one a sibling site under cadegray.dev makes it send.
//   - Authorization: Bearer <token>, for scripts. No CSRF check: a cross-site page cannot set
//     that header.
//
// With AUTH_API_URL unset everything is open, as before (local development, IIS behind
// Windows Authentication).

export const SESSION_COOKIE = 'cg_session';
export const CSRF_COOKIE = 'cg_csrf';
export const CSRF_HEADER = 'x-csrf-token';

const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 1000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export class AuthUnavailable extends Error {}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (!name || name in out) continue;
    let value = part.slice(i + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

// Asks admin-site-api who a token belongs to and remembers the answer briefly, so a page
// load's burst of requests costs one lookup. A token signed out elsewhere keeps working here
// for at most CACHE_TTL_MS. Rejections are not cached, so signing in takes effect at once.
export class Verifier {
  constructor(authApiUrl, { fetchImpl = fetch, now = Date.now } = {}) {
    this.meUrl = `${String(authApiUrl).replace(/\/+$/, '')}/me`;
    this.fetch = fetchImpl;
    this.now = now;
    this.cache = new Map();
  }

  // The user, null if the token is not valid, or throws AuthUnavailable.
  async lookup(token) {
    // Keyed on a hash so the cache never holds a usable token.
    const key = createHash('sha256').update(token).digest('hex');
    const hit = this.cache.get(key);
    if (hit && this.now() < hit.expires) return hit.user;

    let res;
    try {
      res = await this.fetch(this.meUrl, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      throw new AuthUnavailable(`GET /me failed: ${err.message}`);
    }
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new AuthUnavailable(`GET /me answered ${res.status}`);

    let user;
    try {
      user = await res.json();
    } catch {
      throw new AuthUnavailable('unreadable /me response');
    }
    if (!user?.username) throw new AuthUnavailable('unreadable /me response');
    user = { id: user.id, username: String(user.username), isAdmin: user.is_admin === true };

    if (this.cache.size >= CACHE_MAX) {
      const now = this.now();
      for (const [k, c] of this.cache) if (now >= c.expires) this.cache.delete(k);
      if (this.cache.size >= CACHE_MAX) this.cache.clear();
    }
    this.cache.set(key, { user, expires: this.now() + CACHE_TTL_MS });
    return user;
  }
}

// Only a Bearer header counts. Any other Authorization header, such as the Basic one a
// browser repeats on every request once a proxy's password prompt has been answered, is not
// ours and is ignored, so the session cookie is still read. Treating it as a failed credential
// sent signed-in visitors to login.cadegray.dev and straight back, round and round.
function credential(req, cookies) {
  const m = /^Bearer\s+(.+)$/i.exec(req.get('authorization') ?? '');
  if (m) return { token: m[1].trim(), fromCookie: false };
  return { token: cookies[SESSION_COOKIE] ?? '', fromCookie: true };
}

function csrfOk(req, cookies) {
  if (SAFE_METHODS.has(req.method)) return true;
  const cookie = cookies[CSRF_COOKIE] ?? '';
  const header = req.get(CSRF_HEADER) ?? '';
  if (!cookie || !header) return false;
  const a = Buffer.from(cookie);
  const b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

// A page load (as opposed to a fetch from the app) gets a redirect or a short HTML page
// rather than JSON, so a signed-out visitor lands on the sign-in form.
const wantsPage = (req, apiPrefix) => req.method === 'GET' && !req.path.startsWith(apiPrefix) && req.accepts(['json', 'html']) === 'html';

// The address to come back to after signing in. Behind Caddy the public scheme is in
// X-Forwarded-Proto; Host is passed through as is. A forged value only misdirects the person
// sending it, and login.cadegray.dev only returns to origins on its allowlist.
function publicUrl(req) {
  const proto = (req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
  return `${proto}://${req.get('host')}${req.originalUrl}`;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(res, status, title, body) {
  res
    .status(status)
    .type('html')
    .set('Cache-Control', 'no-store')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
        `<title>${escapeHtml(title)} · Clique</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#222}` +
        `@media(prefers-color-scheme:dark){body{background:#000;color:#eee}a{color:#8ab4f8}}</style></head>` +
        `<body><h1>${escapeHtml(title)}</h1>${body}</body></html>`,
    );
}

// What installing Clique as an app needs before anyone has signed in. Browsers fetch the
// manifest and the home-screen icons without cookies, so behind sign-in they would get a 401
// and the app could not be installed. None of it says anything about the board.
export const PUBLIC_FILES = ['/manifest.webmanifest', '/sw.js'];
export const PUBLIC_PREFIXES = ['/icons/'];

const isPublic = (req) =>
  (req.method === 'GET' || req.method === 'HEAD') &&
  (PUBLIC_FILES.includes(req.path) || PUBLIC_PREFIXES.some((p) => req.path.startsWith(p) && !req.path.includes('..')));

// Express middleware guarding everything it is mounted in front of.
//   apiPrefix: requests under it always get JSON answers (e.g. "/api").
export function requireAdmin({ verifier, loginUrl, apiPrefix = '/api', log = console }) {
  const login = String(loginUrl).replace(/\/+$/, '');
  const signInUrl = (req) => `${login}/?redirect_uri=${encodeURIComponent(publicUrl(req))}`;

  return async (req, res, next) => {
    if (isPublic(req)) return next();
    const cookies = parseCookies(req.get('cookie'));
    const { token, fromCookie } = credential(req, cookies);
    const asPage = wantsPage(req, apiPrefix);

    const signedOut = () => {
      if (asPage) return res.redirect(302, signInUrl(req));
      res.status(401).json({ error: 'Sign in required', code: 'signed_out', login: login });
    };

    if (!token) return signedOut();
    if (fromCookie && !csrfOk(req, cookies))
      return res.status(403).json({ error: 'Missing or invalid CSRF token. Reload the page and try again.', code: 'csrf' });

    let user;
    try {
      user = await verifier.lookup(token);
    } catch (err) {
      log.error(`Sign-in check failed: ${err.message}`);
      if (asPage)
        return page(res, 502, 'Sign-in is unavailable', '<p>Clique could not reach the cadegray.dev sign-in service. Try again in a minute.</p>');
      return res.status(502).json({ error: 'The sign-in service could not be reached', code: 'auth_unavailable' });
    }
    if (!user) return signedOut();
    if (!user.isAdmin) {
      if (asPage)
        return page(
          res,
          403,
          'No access',
          `<p>You're signed in as <strong>${escapeHtml(user.username)}</strong>, which doesn't have access to Clique.</p>` +
            `<p><a href="${escapeHtml(`${login}/account`)}">Switch account</a></p>`,
        );
      return res.status(403).json({ error: 'This account does not have access to Clique', code: 'not_admin', username: user.username });
    }

    req.user = user;
    next();
  };
}
