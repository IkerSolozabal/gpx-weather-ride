import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handle } from '../server/worker.js';
import { fetchCourse, parseCourseLink, parseCoursePage } from '../web/js/lib/garmin.js';

const code = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.code;
  }
  return 'ok';
};

/** Página como la de Garmin: los datos, repartidos en varios trozos. */
function page(geoPoints, name = 'Vuelta "larga" por Dénia') {
  const data = `7:["$",{"course":{"courseName":${JSON.stringify(name)},"startNote":null,"geoPoints":${JSON.stringify(geoPoints)},"x":[1]}}]\n`;
  const cut = Math.floor(data.length / 2);
  const push = (s) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
  return `<!DOCTYPE html><html><body><script>(self.__next_f=self.__next_f||[]).push([0])</script>${push('1:"a"\n')}${push(data.slice(0, cut))}${push(data.slice(cut))}</body></html>`;
}
const GEO = [
  { latitude: 38.84, longitude: 0.09, elevation: 8.11, distance: 0 },
  { latitude: 38.85, longitude: 0.1, elevation: 7.78, distance: 18 },
];

test('reconoce los enlaces de rutas de Garmin Connect', () => {
  for (const text of [
    'https://connect.garmin.com/app/course/533844922',
    'https://connect.garmin.com/modern/course/533844922?x=1',
    'https://connect.garmin.com/embed/course/533844922/',
    'connect.garmin.com/course/533844922',
    'Mira esta ruta: https://connect.garmin.com/app/course/533844922 ¿vamos?',
  ]) assert.equal(parseCourseLink(text), '533844922', text);
});

test('explica por qué no vale un enlace y no acepta dominios parecidos', () => {
  for (const [text, expected] of [
    ['', 'invalid'],
    [undefined, 'invalid'],
    ['mi ruta favorita', 'invalid'],
    ['https://connect.garmin.com/app/activity/1', 'activity'],
    ['https://connect.garmin.com/app/courses', 'unsupported'],
    ['https://www.strava.com/routes/1', 'strava'],
    ['https://strava.app.link/x', 'strava'],
    ['https://www.komoot.com/tour/1', 'unsupported'],
    ['https://connect.garmin.com.evil.example/app/course/1', 'unsupported'],
    ['https://connect.garmin.com@evil.example/app/course/1', 'unsupported'],
  ]) assert.equal(code(() => parseCourseLink(text)), expected, text);
});

test('extrae nombre, puntos y altitud de la página de Garmin', () => {
  assert.deepEqual(parseCoursePage(page(GEO)), {
    name: 'Vuelta "larga" por Dénia',
    points: [{ lat: 38.84, lon: 0.09, ele: 8.11 }, { lat: 38.85, lon: 0.1, ele: 7.78 }],
  });
});

test('una ruta con toda la altitud a 0 se trata como si no la trajera', () => {
  assert.deepEqual(parseCoursePage(page(GEO.map((p) => ({ ...p, elevation: 0 })))).points.map((p) => p.ele), [null, null]);
});

test('avisa si la página no trae recorrido', () => {
  for (const html of ['', '<html>otra cosa</html>', page(null), page([]), page([GEO[0]])]) assert.equal(code(() => parseCoursePage(html)), 'format');
});

test('el intermediario solo pide rutas a Garmin y devuelve la página como texto', async () => {
  const calls = [];
  const garmin = (status, body = '') => async (url) => {
    calls.push(url);
    return new Response(body, { status });
  };
  const ask = (path, upstream, init) => handle(new Request(`https://pre.gpx.sogra.es${path}`, init), upstream);

  const ok = await ask('/api/garmin/course/7', garmin(200, 'página'));
  assert.equal(await ok.text(), 'página');
  assert.match(ok.headers.get('content-type'), /^text\/plain/);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(calls, ['https://connect.garmin.com/embed/course/7']);

  for (const path of ['/api/garmin/course/7/../../x', '/api/garmin/course/abc', '/api/garmin/activity/7', '/api/']) {
    assert.equal((await ask(path, garmin(200))).status, 404, path);
  }
  assert.equal((await ask('/api/garmin/course/7', garmin(200), { method: 'POST' })).status, 405);
  assert.equal(calls.length, 1);

  for (const [status, expected] of [[404, 404], [429, 429], [403, 502], [302, 502], [500, 502]]) {
    assert.equal((await ask('/api/garmin/course/7', garmin(status, null))).status, expected);
  }
  assert.equal((await ask('/api/garmin/course/7', async () => { throw new Error('red'); })).status, 504);
});

test('fetchCourse: dirección y errores', async () => {
  const urls = [];
  const ask = (status, body) => fetchCourse('7', { base: 'https://x/api/', fetchImpl: async (u) => (urls.push(u), new Response(body, { status })) });
  assert.equal((await ask(200, page(GEO))).points.length, 2);
  assert.equal(urls[0], 'https://x/api/garmin/course/7');
  for (const [status, expected] of [[404, 'not_found'], [429, 'rate_limit'], [502, 'upstream'], [200, 'format']]) await assert.rejects(ask(status, ''), { code: expected });
  await assert.rejects(fetchCourse('7', { base: 'https://x/api/', fetchImpl: () => Promise.reject(new TypeError('red')) }), { code: 'network' });
});

test('cada error tiene su texto en los dos idiomas', async () => {
  globalThis.document = { documentElement: {} };
  const { setLang, t } = await import('../web/js/i18n.js');
  const codes = ['invalid', 'unsupported', 'strava', 'activity', 'not_found', 'rate_limit', 'format', 'upstream', 'network'];
  const texts = ['es', 'en'].map((lang) => (setLang(lang), codes.map((c) => t(`err_link_${c}`))));
  codes.forEach((c, i) => {
    assert.notEqual(texts[0][i], `err_link_${c}`);
    assert.notEqual(texts[0][i], texts[1][i]);
  });
  delete globalThis.document;
});
