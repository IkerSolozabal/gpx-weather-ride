import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseRouteUrl } from '../web/js/lib/route-url.js';

const code = (text) => {
  try {
    parseRouteUrl(text);
  } catch (err) {
    return err.code;
  }
  return 'ok';
};

test('reconoce rutas de Strava y conserva los identificadores largos', () => {
  const route = { provider: 'strava', kind: 'route', id: '3141592653589793238', url: 'https://www.strava.com/routes/3141592653589793238' };
  for (const text of [
    'https://www.strava.com/routes/3141592653589793238',
    ' strava.com/routes/3141592653589793238/ ',
    'https://m.strava.com/routes/3141592653589793238?share_sig=abc&utm=x#top',
    'Mira esta ruta: https://www.strava.com/routes/3141592653589793238 ¿vamos?',
  ]) assert.deepEqual(parseRouteUrl(text), route, text);
});

test('reconoce rutas y actividades de Garmin Connect en sus distintas direcciones', () => {
  for (const prefix of ['', 'modern/', 'app/']) {
    assert.deepEqual(parseRouteUrl(`https://connect.garmin.com/${prefix}course/123`), {
      provider: 'garmin',
      kind: 'course',
      id: '123',
      url: 'https://connect.garmin.com/app/course/123',
    });
    assert.equal(parseRouteUrl(`https://connect.garmin.com/${prefix}activity/456?share_unique_id=1`).kind, 'activity');
  }
});

test('explica por qué no vale un enlace', () => {
  assert.equal(code(''), 'invalid');
  assert.equal(code(undefined), 'invalid');
  assert.equal(code('mi ruta favorita'), 'invalid');
  assert.equal(code('https://www.strava.com/activities/123'), 'strava_activity');
  assert.equal(code('https://strava.app.link/AbCdEf'), 'short');
  assert.equal(code('https://www.strava.com/athletes/1'), 'unsupported');
  assert.equal(code('https://www.strava.com/routes/new'), 'unsupported');
  assert.equal(code('https://www.komoot.com/tour/1'), 'unsupported');
});

test('no se deja engañar por dominios parecidos', () => {
  for (const url of [
    'https://www.strava.com.evil.example/routes/1',
    'https://evilstrava.com/routes/1',
    'https://www.strava.com@evil.example/routes/1',
    'https://connect.garmin.com.evil.example/course/1',
    'http://127.0.0.1/routes/1',
  ]) assert.equal(code(url), 'unsupported', url);
});
