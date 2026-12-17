/**
 * Servicio de importación de rutas: convierte un enlace de Strava o Garmin en GPX.
 *
 *   GET  status            Qué proveedores hay y si el navegador tiene Strava conectado
 *   POST route  {url}      El GPX, o {error: código}
 *   GET  strava/login      Lleva a Strava para dar permiso
 *   GET  strava/callback   Vuelta de Strava; redirige a la app con ?strava=ok|denied|error
 *   POST strava/logout     Retira el permiso y borra la cookie
 *
 * Es una función de Request a Response: la usan worker.js (Cloudflare) y scripts/dev-server.mjs.
 * No guarda ni registra enlaces, rutas ni tokens.
 */

import { Buffer } from 'node:buffer';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { parseRouteUrl, RouteUrlError } from '../web/js/lib/route-url.js';
import { garminGpx } from './garmin.js';
import { cookie, readCookie, seal, unseal } from './session.js';
import { authorizeUrl, exchangeCode, freshSession, revoke, stravaGpx } from './strava.js';
import { ImportError } from './upstream.js';

const SESSION = 'gwr_strava';
const STATE = 'gwr_strava_state';
const SESSION_AGE = 180 * 86_400;
const MAX_REQUEST = 4096;

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.body ?? []) {
    size += chunk.length;
    if (size > MAX_REQUEST) throw new ImportError('invalid', 400);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ImportError('invalid', 400);
  }
}

function same(a, b) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

const json = (status, body) => Response.json(body, { status });

/** @returns {(req: Request) => Promise<Response>} */
export function createHandler(cfg, fetchImpl = (...args) => fetch(...args)) {
  const deps = { cfg, fetchImpl };
  const appOrigin = new URL(cfg.appUrl).origin;
  const cookieOpts = { path: cfg.basePath, secure: cfg.secureCookies };
  const setSession = (session) => cookie(SESSION, seal(session, cfg.secret), { ...cookieOpts, maxAge: SESSION_AGE });
  const clear = (name) => cookie(name, '', { ...cookieOpts, maxAge: 0 });
  const cookieOf = (req, name) => readCookie(req.headers.get('cookie'), name);
  const sessionOf = (req) => (cfg.strava.enabled ? unseal(cookieOf(req, SESSION), cfg.secret) : null);

  const withCookies = (res, ...cookies) => {
    for (const c of cookies) res.headers.append('Set-Cookie', c);
    return res;
  };
  const redirect = (url) => new Response(null, { status: 302, headers: { Location: url } });
  const errorResponse = (err) => {
    if (err instanceof ImportError) return json(err.status, { error: err.code });
    console.error(err);
    return json(500, { error: 'upstream' });
  };
  const gpxResponse = (gpx) => new Response(gpx, { headers: { 'Content-Type': 'application/gpx+xml; charset=utf-8' } });
  const backToApp = (result, ...cookies) => {
    const u = new URL(cfg.appUrl);
    u.searchParams.set('strava', result);
    return withCookies(redirect(u.href), ...cookies);
  };

  async function stravaRoute(req, target) {
    if (!cfg.strava.enabled) throw new ImportError('not_configured', 501);
    const session = sessionOf(req);
    if (!session) throw new ImportError('auth_required', 401);
    let renewed = [];
    try {
      const fresh = await freshSession(session, deps);
      // Strava invalida el refresh token anterior: la cookie se renueva aunque luego falle la ruta.
      if (fresh !== session) renewed = [setSession(fresh)];
      return withCookies(gpxResponse(await stravaGpx(target, fresh, deps)), ...renewed);
    } catch (err) {
      return withCookies(errorResponse(err), ...(err.code === 'auth_required' ? [clear(SESSION)] : renewed));
    }
  }

  async function route(req) {
    let target;
    try {
      target = parseRouteUrl((await readJson(req))?.url);
    } catch (err) {
      throw err instanceof RouteUrlError ? new ImportError(err.code, 400) : err;
    }
    return target.provider === 'garmin' ? gpxResponse(await garminGpx(target, deps)) : stravaRoute(req, target);
  }

  function login() {
    if (!cfg.strava.enabled) return backToApp('error');
    const state = randomBytes(24).toString('base64url');
    return withCookies(redirect(authorizeUrl(cfg, state)), cookie(STATE, state, { ...cookieOpts, maxAge: 600 }));
  }

  async function callback(req, query) {
    const done = clear(STATE);
    if (!cfg.strava.enabled || !same(query.get('state') || '', cookieOf(req, STATE))) return backToApp('error', done);
    const scope = (query.get('scope') || '').split(/[\s,]+/);
    // Ha cancelado, o ha desmarcado el permiso de lectura: sin él no se pueden leer rutas.
    if (query.get('error') || !scope.some((s) => s === 'read' || s === 'read_all')) return backToApp('denied', done);
    try {
      return backToApp('ok', done, setSession(await exchangeCode(query.get('code') || '', deps)));
    } catch {
      return backToApp('error', done);
    }
  }

  async function logout(req) {
    const session = sessionOf(req);
    // Si Strava no responde se borra la cookie igualmente.
    if (session) await revoke(session, deps).catch(() => {});
    return withCookies(new Response(null, { status: 204 }), clear(SESSION));
  }

  function dispatch(req, origin) {
    const url = new URL(req.url);
    const path = url.pathname.startsWith(cfg.basePath) ? url.pathname.slice(cfg.basePath.length) : null;
    if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (req.method === 'POST' && origin !== appOrigin) return json(403, { error: 'forbidden' });
    switch (`${req.method} ${path}`) {
      case 'GET status':
        return json(200, { strava: { enabled: cfg.strava.enabled, connected: Boolean(sessionOf(req)) } });
      case 'POST route':
        return route(req);
      case 'GET strava/login':
        return login();
      case 'GET strava/callback':
        return callback(req, url.searchParams);
      case 'POST strava/logout':
        return logout(req);
      default:
        return json(404, { error: 'not_found' });
    }
  }

  return async (req) => {
    const origin = req.headers.get('origin');
    let res;
    try {
      res = await dispatch(req, origin);
    } catch (err) {
      res = errorResponse(err);
    }
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Vary', 'Origin');
    if (origin === appOrigin) {
      // Solo hace falta si la web está en otro dominio (producción en GitHub Pages).
      res.headers.set('Access-Control-Allow-Origin', appOrigin);
      res.headers.set('Access-Control-Allow-Credentials', 'true');
      res.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    }
    return res;
  };
}
