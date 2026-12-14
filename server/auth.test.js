import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { requireAdmin, Verifier, parseCookies } from './auth.js';

// Stands in for admin-site-api's GET /me.
function fakeMe(calls) {
  const users = {
    'admin-token': { id: 1, username: 'cade', is_admin: true },
    'regular-token': { id: 2, username: 'someone@gmail.com', is_admin: false },
  };
  return async (url, { headers }) => {
    calls.n++;
    assert.equal(url, 'https://auth.example/me');
    const token = headers.Authorization.replace(/^Bearer /, '');
    if (token === 'broken') return new Response('', { status: 500 });
    if (token === 'unreachable') throw new Error('connect ECONNREFUSED');
    const user = users[token];
    return user ? Response.json(user) : new Response('', { status: 401 });
  };
}

async function withServer(fn) {
  const calls = { n: 0 };
  const verifier = new Verifier('https://auth.example/', { fetchImpl: fakeMe(calls) });
  const app = express();
  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.use(requireAdmin({ verifier, loginUrl: 'https://login.example/', log: { error() {} } }));
  app.get('/api/items', (req, res) => res.json({ user: req.user.username }));
  app.post('/api/items', (req, res) => res.status(201).json({}));
  app.get('/', (req, res) => res.send('board'));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, calls);
  } finally {
    server.close();
  }
}

const go = (base, path, { method = 'GET', cookie, csrf, bearer, basic, html } = {}) => {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers['X-CSRF-Token'] = csrf;
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (basic) headers.Authorization = `Basic ${btoa('team:password')}`;
  headers.Accept = html ? 'text/html,application/xhtml+xml' : 'application/json';
  return fetch(base + path, { method, headers, redirect: 'manual' });
};

test('parseCookies reads names and values', () => {
  assert.deepEqual(parseCookies('a=1; cg_session=abc%3D; b="q"'), { a: '1', cg_session: 'abc=', b: 'q' });
  assert.deepEqual(parseCookies(undefined), {});
});

test('API requests answer with the reason they were refused', async () => {
  await withServer(async (base) => {
    const cases = [
      ['no credential', {}, 401, 'signed_out'],
      ['unknown session', { cookie: 'cg_session=nope' }, 401, 'signed_out'],
      ['admin cookie', { cookie: 'cg_session=admin-token' }, 200],
      ['regular account', { cookie: 'cg_session=regular-token' }, 403, 'not_admin'],
      ['admin bearer', { bearer: 'admin-token' }, 200],
      ['header wins over cookie', { cookie: 'cg_session=admin-token', bearer: 'regular-token' }, 403, 'not_admin'],
      ['Basic header falls back to the cookie', { cookie: 'cg_session=admin-token', basic: true }, 200],
      ['Basic header alone is signed out', { basic: true }, 401, 'signed_out'],
      ['auth answers 500', { bearer: 'broken' }, 502, 'auth_unavailable'],
      ['auth unreachable', { bearer: 'unreachable' }, 502, 'auth_unavailable'],
    ];
    for (const [name, opts, status, code] of cases) {
      const res = await go(base, '/api/items', opts);
      const body = await res.json();
      assert.equal(res.status, status, name);
      if (code) assert.equal(body.code, code, name);
    }
    const signedOut = await (await go(base, '/api/items')).json();
    assert.equal(signedOut.login, 'https://login.example');
  });
});

test('cookie writes need the CSRF token, bearer writes do not', async () => {
  await withServer(async (base) => {
    const post = (opts) => go(base, '/api/items', { method: 'POST', ...opts }).then((r) => r.status);
    assert.equal(await post({ cookie: 'cg_session=admin-token' }), 403);
    assert.equal(await post({ cookie: 'cg_session=admin-token; cg_csrf=a', csrf: 'b' }), 403);
    assert.equal(await post({ cookie: 'cg_session=admin-token', csrf: 'a' }), 403);
    assert.equal(await post({ cookie: 'cg_session=admin-token; cg_csrf=x1', csrf: 'x1' }), 201);
    assert.equal(await post({ bearer: 'admin-token' }), 201);
  });
});

test('a signed-out page load is sent to sign in and back', async () => {
  await withServer(async (base) => {
    const res = await go(base, '/?view=list', { html: true });
    assert.equal(res.status, 302);
    const to = new URL(res.headers.get('location'));
    assert.equal(to.origin, 'https://login.example');
    assert.equal(to.searchParams.get('redirect_uri'), `${base}/?view=list`);

    const fwd = await fetch(`${base}/`, { headers: { Accept: 'text/html', 'X-Forwarded-Proto': 'https' }, redirect: 'manual' });
    assert.match(new URL(fwd.headers.get('location')).searchParams.get('redirect_uri'), /^https:\/\//);

    const regular = await go(base, '/', { html: true, cookie: 'cg_session=regular-token' });
    assert.equal(regular.status, 403);
    assert.match(await regular.text(), /someone@gmail\.com/);

    // Behind a proxy's password prompt the browser adds a Basic header to every request.
    const behindBasic = await go(base, '/', { html: true, cookie: 'cg_session=admin-token', basic: true });
    assert.equal(behindBasic.status, 200);

    const ok = await go(base, '/', { html: true, cookie: 'cg_session=admin-token' });
    assert.equal(await ok.text(), 'board');
  });
});

test('/health and the files installing the app needs stay open', async () => {
  await withServer(async (base) => {
    assert.equal((await go(base, '/health')).status, 200);
    // Nothing serves these in the test app, so getting past sign-in shows up as a 404.
    for (const path of ['/manifest.webmanifest', '/sw.js', '/icons/icon-192.png'])
      assert.equal((await go(base, path)).status, 404, path);
    assert.equal((await go(base, '/manifest.webmanifest', { method: 'POST' })).status, 401);
    assert.equal((await go(base, '/icons/../api/items')).status, 401);
    assert.equal((await go(base, '/manifest.webmanifest.js')).status, 401);
  });
});

test('answers are cached, rejections are not', async () => {
  let now = 1_000_000;
  const calls = { n: 0 };
  const v = new Verifier('https://auth.example', { fetchImpl: fakeMe(calls), now: () => now });
  for (let i = 0; i < 3; i++) assert.equal((await v.lookup('admin-token')).isAdmin, true);
  assert.equal(calls.n, 1);
  now += 61_000;
  await v.lookup('admin-token');
  assert.equal(calls.n, 2);
  assert.equal(await v.lookup('nope'), null);
  assert.equal(await v.lookup('nope'), null);
  assert.equal(calls.n, 4);
});
