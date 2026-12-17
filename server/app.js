/**
 * Servicio de importación de rutas: convierte un enlace de Strava o Garmin en GPX.
 *
 *   GET  status            Qué proveedores hay y si el navegador tiene Strava conectado
 *   POST route  {url}      El GPX, o {error: código}
 *   GET  strava/login      Lleva a Strava para dar permiso
 *   GET  strava/callback   Vuelta de Strava; redirige a la app con ?strava=ok|denied|error
 *   POST strava/logout     Retira el permiso y borra la cookie
 *
 * No guarda ni registra enlaces, rutas ni tokens.
 */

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
  for await (const chunk of req) {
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

export function createHandler(cfg, fetchImpl = globalThis.fetch) {
  const deps = { cfg, fetchImpl };
  const appOrigin = new URL(cfg.appUrl).origin;
  const cookieOpts = { path: cfg.basePath, secure: cfg.secureCookies };
  const setSession = (session) => cookie(SESSION, seal(session, cfg.secret), { ...cookieOpts, maxAge: SESSION_AGE });
  const clear = (name) => cookie(name, '', { ...cookieOpts, maxAge: 0 });
  const sessionOf = (req) => (cfg.strava.enabled ? unseal(readCookie(req.headers.cookie, SESSION), cfg.secret) : null);

  const json = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
  const backToApp = (res, result, cookies) => {
    const u = new URL(cfg.appUrl);
    u.searchParams.set('strava', result);
    res.writeHead(302, { Location: u.href, 'Set-Cookie': cookies }).end();
  };

  async function route(req, res) {
    let target;
    try {
      target = parseRouteUrl((await readJson(req))?.url);
    } catch (err) {
      throw err instanceof RouteUrlError ? new ImportError(err.code, 400) : err;
    }

    let gpx;
    if (target.provider === 'garmin') {
      gpx = await garminGpx(target, deps);
    } else {
      if (!cfg.strava.enabled) throw new ImportError('not_configured', 501);
      const session = sessionOf(req);
      if (!session) throw new ImportError('auth_required', 401);
      try {
        const fresh = await freshSession(session, deps);
        // Strava invalida el refresh token anterior: la cookie se renueva aunque luego falle la ruta.
        if (fresh !== session) res.setHeader('Set-Cookie', setSession(fresh));
        gpx = await stravaGpx(target, fresh, deps);
      } catch (err) {
        if (err.code === 'auth_required') res.setHeader('Set-Cookie', clear(SESSION));
        throw err;
      }
    }
    res.writeHead(200, { 'Content-Type': 'application/gpx+xml; charset=utf-8' }).end(gpx);
  }

  function login(res) {
    if (!cfg.strava.enabled) return backToApp(res, 'error', []);
    const state = randomBytes(24).toString('base64url');
    res.writeHead(302, { Location: authorizeUrl(cfg, state), 'Set-Cookie': cookie(STATE, state, { ...cookieOpts, maxAge: 600 }) }).end();
  }

  async function callback(req, res, query) {
    const done = clear(STATE);
    if (!cfg.strava.enabled || !same(query.get('state') || '', readCookie(req.headers.cookie, STATE))) return backToApp(res, 'error', [done]);
    const scope = (query.get('scope') || '').split(/[\s,]+/);
    // Ha cancelado, o ha desmarcado el permiso de lectura: sin él no se pueden leer rutas.
    if (query.get('error') || !scope.some((s) => s === 'read' || s === 'read_all')) return backToApp(res, 'denied', [done]);
    try {
      backToApp(res, 'ok', [done, setSession(await exchangeCode(query.get('code') || '', deps))]);
    } catch {
      backToApp(res, 'error', [done]);
    }
  }

  async function logout(req, res) {
    const session = sessionOf(req);
    // Si Strava no responde se borra la cookie igualmente.
    if (session) await revoke(session, deps).catch(() => {});
    res.writeHead(204, { 'Set-Cookie': clear(SESSION) }).end();
  }

  return async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = url.pathname.startsWith(cfg.basePath) ? url.pathname.slice(cfg.basePath.length) : null;
    const { origin } = req.headers;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    if (origin === appOrigin) {
      // Solo hace falta si la web está en otro dominio (GitHub Pages).
      res.setHeader('Access-Control-Allow-Origin', appOrigin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    try {
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
      if (req.method === 'POST' && origin !== appOrigin) return json(res, 403, { error: 'forbidden' });
      switch (`${req.method} ${path}`) {
        case 'GET healthz':
          return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok\n');
        case 'GET status':
          return json(res, 200, { strava: { enabled: cfg.strava.enabled, connected: Boolean(sessionOf(req)) } });
        case 'POST route':
          return await route(req, res);
        case 'GET strava/login':
          return login(res);
        case 'GET strava/callback':
          return await callback(req, res, url.searchParams);
        case 'POST strava/logout':
          return await logout(req, res);
        default:
          return json(res, 404, { error: 'not_found' });
      }
    } catch (err) {
      if (!(err instanceof ImportError)) console.error(err);
      if (res.headersSent) return res.destroy();
      return err instanceof ImportError ? json(res, err.status, { error: err.code }) : json(res, 500, { error: 'upstream' });
    }
  };
}
