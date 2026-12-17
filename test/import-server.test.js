import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import { createHandler } from '../server/app.js';
import { loadServerConfig } from '../server/config.js';
import { seal, unseal } from '../server/session.js';
import { IMPORT_ERRORS, fetchRouteGpx, importEndpoint } from '../web/js/lib/route-import.js';
import { parseGpx } from '../web/js/lib/gpx.js';
import { straightLine, toGpx } from './helpers.js';

const APP = 'https://pre.gpx.sogra.es';
const SECRET = 'x'.repeat(32);
const GPX = toGpx(straightLine({ km: 5 }), { name: 'Vuelta' });
const ENV = { IMPORT_APP_URL: `${APP}/app/`, STRAVA_CLIENT_ID: '1', STRAVA_CLIENT_SECRET: 'secreto', IMPORT_SESSION_SECRET: SECRET };
const GARMIN = { ...ENV, GARMIN_COURSE_GPX_URL: 'https://garmin.example/course/{id}.gpx' };
const STRAVA_LINK = 'https://www.strava.com/routes/3141592653589793238';
const GARMIN_LINK = 'https://connect.garmin.com/modern/course/77';

const servers = [];
after(() => servers.forEach((s) => s.close()));

/** Arranca el servicio con un fetch falso; `calls` recoge lo que se pide fuera. */
async function start(upstream = () => new Response('', { status: 500 }), env = ENV) {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url, init });
    return upstream(url, init);
  };
  const server = createServer(createHandler(loadServerConfig(env), fake));
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  const call = (path, { cookie = '', origin = APP, ...init } = {}) => fetch(base + path, { redirect: 'manual', ...init, headers: { cookie, ...(origin && { origin }), ...init.headers } });
  const route = (url, opts) => call('route', { method: 'POST', body: JSON.stringify({ url }), ...opts });
  return { calls, call, route };
}

const session = (hours = 5) => `gwr_strava=${seal({ access: 'A', refresh: 'R', expiresAt: Date.now() + hours * 3600_000 }, SECRET)}`;
const errorOf = async (res) => [res.status, (await res.json()).error];
const sealed = (res) => {
  const c = res.headers.getSetCookie().find((s) => s.startsWith('gwr_strava='));
  return c && unseal(c.slice('gwr_strava='.length).split(';')[0], SECRET);
};

test('importa una ruta de Strava con la cuenta de quien la pide', async () => {
  const { calls, route } = await start(() => new Response(GPX));
  const res = await route(STRAVA_LINK, { cookie: session() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(parseGpx(await res.text()).name, 'Vuelta');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.strava.com/api/v3/routes/3141592653589793238/export_gpx');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer A');
});

test('sin conectar, con cookie manipulada o con permiso retirado pide conectar Strava', async () => {
  const { calls, route } = await start(() => new Response('', { status: 401 }));
  assert.deepEqual(await errorOf(await route(STRAVA_LINK)), [401, 'auth_required']);
  assert.deepEqual(await errorOf(await route(STRAVA_LINK, { cookie: 'gwr_strava=manipulada' })), [401, 'auth_required']);
  assert.equal(calls.length, 0);
  const revoked = await route(STRAVA_LINK, { cookie: session() });
  assert.match(revoked.headers.get('set-cookie'), /^gwr_strava=;.*Max-Age=0/);
  assert.deepEqual(await errorOf(revoked), [401, 'auth_required']);
});

test('renueva el token a punto de caducar y guarda el nuevo aunque la ruta falle', async () => {
  const { calls, route } = await start((url) =>
    url.endsWith('/oauth/token') ? Response.json({ access_token: 'A2', refresh_token: 'R2', expires_at: Date.now() / 1000 + 21600 }) : new Response('', { status: 404 }),
  );
  const res = await route(STRAVA_LINK, { cookie: session(0.5) });
  assert.equal(calls[0].init.body.get('refresh_token'), 'R');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer A2');
  assert.equal(sealed(res).refresh, 'R2');
  assert.deepEqual(await errorOf(res), [404, 'not_found']);
});

test('traduce los fallos de Strava', async () => {
  for (const [status, expected] of [[403, 'forbidden'], [404, 'not_found'], [429, 'rate_limit'], [500, 'upstream']]) {
    const { route } = await start(() => new Response('', { status }));
    assert.equal((await errorOf(await route(STRAVA_LINK, { cookie: session() })))[1], expected);
  }
  const timeout = await start(() => Promise.reject(new DOMException('', 'TimeoutError')));
  assert.deepEqual(await errorOf(await timeout.route(STRAVA_LINK, { cookie: session() })), [504, 'timeout']);
  const big = await start(() => new Response('x'.repeat(1_200_000)), { ...ENV, GPX_MAX_FILE_MB: '1' });
  assert.deepEqual(await errorOf(await big.route(STRAVA_LINK, { cookie: session() })), [413, 'too_big']);
});

test('conectar Strava: comprueba el state y deja la sesión en una cookie que el navegador no lee', async () => {
  const { calls, call } = await start(() => Response.json({ access_token: 'A', refresh_token: 'R', expires_at: 2e9 }));
  const login = await call('strava/login');
  const to = new URL(login.headers.get('location'));
  assert.equal(to.origin + to.pathname, 'https://www.strava.com/oauth/authorize');
  assert.equal(to.searchParams.get('redirect_uri'), `${APP}/api/strava/callback`);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const state = to.searchParams.get('state');

  for (const [query, opts, result] of [
    [`state=otro&code=c&scope=read`, { cookie }, 'error'],
    [`state=${state}&code=c&scope=read`, {}, 'error'],
    [`state=${state}&error=access_denied`, { cookie }, 'denied'],
    [`state=${state}&code=c&scope=`, { cookie }, 'denied'],
  ]) {
    const res = await call(`strava/callback?${query}`, opts);
    assert.equal(res.headers.get('location'), `${APP}/app/?strava=${result}`);
    assert.equal(sealed(res), undefined);
  }
  assert.equal(calls.length, 0);

  const ok = await call(`strava/callback?state=${state}&code=c&scope=read,read_all`, { cookie });
  assert.equal(ok.headers.get('location'), `${APP}/app/?strava=ok`);
  assert.deepEqual(sealed(ok), { access: 'A', refresh: 'R', expiresAt: 2e12 });
  const set = ok.headers.getSetCookie().find((s) => s.startsWith('gwr_strava='));
  assert.match(set, /Path=\/api\/; .*HttpOnly; SameSite=Lax; Secure$/);
});

test('status y desconectar', async () => {
  const { calls, call } = await start(() => new Response('{}'));
  assert.deepEqual(await (await call('status')).json(), { strava: { enabled: true, connected: false } });
  assert.deepEqual(await (await call('status', { cookie: session() })).json(), { strava: { enabled: true, connected: true } });
  const res = await call('strava/logout', { method: 'POST', cookie: session() });
  assert.equal(res.status, 204);
  assert.equal(calls[0].url, 'https://www.strava.com/oauth/revoke');
  assert.match(res.headers.get('set-cookie'), /Max-Age=0/);
});

test('Garmin: sin dirección configurada no se consulta nada', async () => {
  const { calls, route } = await start();
  assert.deepEqual(await errorOf(await route(GARMIN_LINK)), [501, 'not_configured']);
  assert.equal(calls.length, 0);
});

test('Garmin: usa la dirección configurada y reconoce los bloqueos', async () => {
  const ok = await start(() => new Response(GPX), GARMIN);
  assert.equal((await ok.route(GARMIN_LINK)).status, 200);
  assert.equal(ok.calls[0].url, 'https://garmin.example/course/77.gpx');
  for (const [make, expected] of [
    [() => new Response('', { status: 302, headers: { location: 'https://sso.garmin.com/' } }), 'blocked'],
    [() => new Response('', { status: 403 }), 'blocked'],
    [() => new Response('<!doctype html><html><body>Sign in</body></html>'), 'blocked'],
    [() => new Response('{}'), 'bad_gpx'],
    [() => new Response('', { status: 404 }), 'not_found'],
  ]) {
    const { route } = await start(make, GARMIN);
    assert.equal((await errorOf(await route(GARMIN_LINK)))[1], expected);
  }
});

test('rechaza peticiones de otras webs, enlaces no admitidos y cuerpos raros', async () => {
  const { calls, call, route } = await start(() => new Response(GPX), GARMIN);
  for (const origin of ['https://evil.example', '']) assert.equal((await route(GARMIN_LINK, { origin })).status, 403);
  assert.equal((await call('status', { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
  assert.deepEqual(await errorOf(await route('https://evil.example/routes/1')), [400, 'unsupported']);
  assert.deepEqual(await errorOf(await call('route', { method: 'POST', body: 'no es json' })), [400, 'invalid']);
  assert.deepEqual(await errorOf(await call('route', { method: 'POST', body: 'null' })), [400, 'invalid']);
  assert.deepEqual(await errorOf(await route('x'.repeat(5000))), [400, 'invalid']);
  assert.equal((await call('otra')).status, 404);
  assert.equal(calls.length, 0);
});

test('la configuración del servicio falla pronto si está mal', () => {
  assert.throws(() => loadServerConfig({ ...ENV, IMPORT_SESSION_SECRET: 'corto' }), /IMPORT_SESSION_SECRET/);
  assert.throws(() => loadServerConfig({ GARMIN_COURSE_GPX_URL: 'https://x/sin-id' }), /GARMIN_COURSE_GPX_URL/);
  assert.equal(loadServerConfig({}).strava.enabled, false);
});

test('cliente: dirección del servicio y códigos de error', async () => {
  assert.equal(importEndpoint('../api/', 'route', `${APP}/app/`), `${APP}/api/route`);
  assert.equal(importEndpoint('https://api.gpx.sogra.es/api', 'route', 'https://gpx.sogra.es/app/'), 'https://api.gpx.sogra.es/api/route');
  const answer = (res) => fetchRouteGpx('x', 'y', { fetchImpl: async () => res });
  assert.equal(await answer(new Response(GPX)), GPX);
  await assert.rejects(answer(new Response('{"error":"blocked"}', { status: 502 })), { code: 'blocked' });
  await assert.rejects(answer(new Response('<html>502</html>', { status: 502 })), { code: 'upstream' });
  await assert.rejects(fetchRouteGpx('x', 'y', { fetchImpl: () => Promise.reject(new TypeError('red')) }), { code: 'network' });
});

test('cada código de error tiene su texto en los dos idiomas', async () => {
  globalThis.document = { documentElement: {} };
  const { setLang, t } = await import('../web/js/i18n.js');
  const texts = {};
  for (const lang of ['es', 'en']) {
    setLang(lang);
    texts[lang] = IMPORT_ERRORS.map((code) => t(`err_link_${code}`));
    IMPORT_ERRORS.forEach((code, i) => assert.notEqual(texts[lang][i], `err_link_${code}`));
  }
  texts.es.forEach((s, i) => assert.notEqual(s, texts.en[i]));
  delete globalThis.document;
});
