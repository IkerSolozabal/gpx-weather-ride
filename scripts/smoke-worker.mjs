// Prueba la web y el servicio de importación en el motor de Cloudflare Workers (`wrangler dev`),
// con un Strava simulado. Lo ejecuta .github/workflows/pre.yml sobre dist/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';

const WEB = 'http://127.0.0.1:8787';
const GPX = '<gpx><trk><name>Prueba</name><trkseg><trkpt lat="43" lon="-2"/><trkpt lat="43.1" lon="-2"/></trkseg></trk></gpx>';

const strava = createServer((req, res) => {
  if (req.url.startsWith('/oauth/')) return res.end(JSON.stringify({ access_token: 'A', refresh_token: 'R', expires_at: 4e9 }));
  if (req.url === '/api/routes/3141592653589793238/export_gpx' && req.headers.authorization === 'Bearer A') return res.end(GPX);
  return res.writeHead(404).end();
}).listen(9000, '127.0.0.1');

const vars = {
  IMPORT_APP_URL: `${WEB}/app/`,
  STRAVA_CLIENT_ID: '1',
  STRAVA_CLIENT_SECRET: 'simulado',
  IMPORT_SESSION_SECRET: 'solo-para-la-prueba-0123456789abcdef',
  STRAVA_OAUTH_URL: 'http://127.0.0.1:9000/oauth',
  STRAVA_API_URL: 'http://127.0.0.1:9000/api',
};
const wrangler = spawn('npx', ['--yes', 'wrangler@4.175.0', 'dev', '--ip', '127.0.0.1', '--port', '8787', ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`])], {
  stdio: ['ignore', 'inherit', 'inherit'],
  detached: true, // para poder parar también a workerd
});

const get = (path, init = {}) => fetch(WEB + path, { redirect: 'manual', ...init });
const post = (url, cookie = '') => get('/api/route', { method: 'POST', headers: { origin: WEB, cookie }, body: JSON.stringify({ url }) });
const cookieOf = (res, name) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0];

async function ready() {
  for (let i = 0; i < 90; i++) {
    if (await get('/api/status').then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('wrangler dev no ha arrancado');
}

try {
  await ready();
  assert.equal((await get('/')).status, 200);
  const app = await get('/app/');
  assert.equal(app.status, 200);
  assert.match(await app.text(), /noindex/);
  assert.match(await (await get('/config.js')).text(), /"importApiUrl": "\.\.\/api\/"/);
  assert.equal((await get('/no-existe')).status, 404);

  assert.deepEqual(await (await get('/api/status')).json(), { strava: { enabled: true, connected: false } });
  assert.equal((await post('https://connect.garmin.com/app/course/1')).status, 501);
  const link = 'https://www.strava.com/routes/3141592653589793238';
  assert.equal((await post(link)).status, 401);

  const login = await get('/api/strava/login');
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  const back = await get(`/api/strava/callback?state=${state}&code=c&scope=read,read_all`, { headers: { cookie: cookieOf(login, 'gwr_strava_state') } });
  assert.equal(back.headers.get('location'), `${WEB}/app/?strava=ok`);
  const route = await post(link, cookieOf(back, 'gwr_strava'));
  assert.equal(route.status, 200);
  assert.equal(await route.text(), GPX);
  console.log('Worker: todo correcto');
} finally {
  process.kill(-wrangler.pid);
  strava.close();
}
