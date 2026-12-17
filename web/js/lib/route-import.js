/**
 * Cliente del servicio de importación (server/): pide el GPX de un enlace de Strava o Garmin.
 * Solo se usa si hay servicio configurado (ROUTE_IMPORT_URL).
 */

/** Códigos de error que puede devolver el servicio; cada uno tiene su texto `err_link_*` en i18n.js. */
export const IMPORT_ERRORS = Object.freeze([
  'invalid',
  'unsupported',
  'short',
  'strava_activity',
  'auth_required',
  'forbidden',
  'not_found',
  'blocked',
  'not_configured',
  'rate_limit',
  'too_big',
  'bad_gpx',
  'timeout',
  'upstream',
  'network',
]);

export class RouteImportError extends Error {
  constructor(code) {
    super(code);
    this.code = IMPORT_ERRORS.includes(code) ? code : 'upstream';
  }
}

/** Dirección de un recurso del servicio. `base` puede ser relativa a la página (../api/). */
export function importEndpoint(base, path, pageUrl) {
  return new URL(path, new URL(base.endsWith('/') ? base : `${base}/`, pageUrl)).href;
}

/** @returns {Promise<string>} El GPX de la ruta. */
export async function fetchRouteGpx(endpoint, url, { signal, fetchImpl = globalThis.fetch } = {}) {
  let res;
  let body;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal,
    });
    body = await res.text();
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new RouteImportError('network');
  }
  if (res.ok) return body;
  let code = 'upstream'; // p. ej. un 502 del proxy si el servicio está parado
  try {
    code = JSON.parse(body).error;
  } catch {
    /* la respuesta no viene del servicio */
  }
  throw new RouteImportError(code);
}
