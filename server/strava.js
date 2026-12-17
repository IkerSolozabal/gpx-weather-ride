/**
 * Strava, con su API oficial. Cada persona conecta su cuenta (OAuth) y solo recibe lo que Strava
 * le deja ver a ella: los términos de la API no permiten enseñar a otros los datos de una cuenta.
 */

import { Buffer } from 'node:buffer';
import { ImportError, readGpx, request } from './upstream.js';

/** read: rutas públicas; read_all: también las privadas propias. */
const SCOPE = 'read,read_all';

/** Strava recomienda renovar cuando queda una hora o menos. */
const RENEW_MS = 3600_000;

export function authorizeUrl(cfg, state) {
  const u = new URL(`${cfg.strava.oauthUrl}/authorize`);
  u.search = new URLSearchParams({
    client_id: cfg.strava.clientId,
    redirect_uri: `${cfg.publicUrl}strava/callback`,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: SCOPE,
    state,
  });
  return u.href;
}

async function requestToken(params, { cfg, fetchImpl }) {
  const res = await request(`${cfg.strava.oauthUrl}/token`, {
    cfg,
    fetchImpl,
    method: 'POST',
    body: new URLSearchParams({ client_id: cfg.strava.clientId, client_secret: cfg.strava.clientSecret, ...params }),
  });
  if (res.status === 429) throw new ImportError('rate_limit', 429);
  if (res.status >= 500) throw new ImportError('upstream');
  // Código o refresh token caducado o revocado: hay que volver a conectar.
  if (!res.ok) throw new ImportError('auth_required', 401);
  const data = await res.json().catch(() => null);
  if (!data?.access_token || !data.refresh_token || !data.expires_at) throw new ImportError('upstream');
  return { access: data.access_token, refresh: data.refresh_token, expiresAt: data.expires_at * 1000 };
}

export const exchangeCode = (code, deps) => requestToken({ grant_type: 'authorization_code', code }, deps);

/** La misma sesión, o una renovada si está a punto de caducar. */
export async function freshSession(session, deps) {
  if (session.expiresAt - Date.now() > RENEW_MS) return session;
  return requestToken({ grant_type: 'refresh_token', refresh_token: session.refresh }, deps);
}

export async function stravaGpx({ id }, session, { cfg, fetchImpl }) {
  const res = await request(`${cfg.strava.apiUrl}/routes/${id}/export_gpx`, {
    cfg,
    fetchImpl,
    headers: { Authorization: `Bearer ${session.access}` },
  });
  if (res.status === 200) return readGpx(res, cfg.maxBytes);
  if (res.status === 401) throw new ImportError('auth_required', 401);
  if (res.status === 403) throw new ImportError('forbidden', 403);
  if (res.status === 404) throw new ImportError('not_found', 404);
  if (res.status === 429) throw new ImportError('rate_limit', 429);
  throw new ImportError('upstream');
}

/** Retira el permiso de la app en Strava. */
export async function revoke(session, { cfg, fetchImpl }) {
  const basic = Buffer.from(`${cfg.strava.clientId}:${cfg.strava.clientSecret}`).toString('base64');
  await request(`${cfg.strava.oauthUrl}/revoke`, {
    cfg,
    fetchImpl,
    method: 'POST',
    headers: { Authorization: `Basic ${basic}` },
    body: new URLSearchParams({ token: session.refresh }),
  });
}
