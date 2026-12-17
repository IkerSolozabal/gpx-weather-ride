/** Peticiones a Strava y Garmin: con tiempo máximo, sin seguir redirecciones y con tamaño limitado. */

import { Buffer } from 'node:buffer';

export class ImportError extends Error {
  /** @param {string} code Uno de IMPORT_ERRORS (web/js/lib/route-import.js). */
  constructor(code, status = 502) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const USER_AGENT = 'gpx-weather-ride';

/** fetch que convierte los fallos de red en ImportError. */
export async function request(url, { cfg, fetchImpl, headers = {}, ...init }) {
  try {
    return await fetchImpl(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(cfg.timeoutMs),
      headers: { 'User-Agent': USER_AGENT, ...headers },
      ...init,
    });
  } catch (err) {
    throw err.name === 'TimeoutError' ? new ImportError('timeout', 504) : new ImportError('upstream');
  }
}

/** Lee la respuesta sin pasar de `maxBytes`, aunque no declare su tamaño. */
async function readLimited(res, maxBytes) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of res.body ?? []) {
      size += chunk.length;
      if (size > maxBytes) throw new ImportError('too_big', 413);
      chunks.push(chunk);
    }
  } catch (err) {
    if (err instanceof ImportError) throw err;
    throw err.name === 'TimeoutError' ? new ImportError('timeout', 504) : new ImportError('upstream');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Comprueba que una respuesta 200 es un GPX y lo devuelve como texto. */
export async function readGpx(res, maxBytes) {
  const text = await readLimited(res, maxBytes);
  if (/<(?:[\w-]+:)?gpx\b/.test(text)) return text;
  // Una página HTML en lugar del GPX es un inicio de sesión o un control antibots.
  throw /<html\b/i.test(text) ? new ImportError('blocked') : new ImportError('bad_gpx');
}
