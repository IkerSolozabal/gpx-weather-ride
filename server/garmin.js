/**
 * Garmin Connect. No hay API pública para leer las rutas de un enlace (la Courses API es solo
 * para empresas aprobadas) y su robots.txt excluye /app/ y /modern/. Por eso no se consulta nada
 * salvo que se configure una dirección en GARMIN_COURSE_GPX_URL o GARMIN_ACTIVITY_GPX_URL.
 * Si Garmin la rechaza no se intenta esquivar el bloqueo: la app ofrece subir el GPX a mano.
 */

import { ImportError, readGpx, request } from './upstream.js';

export async function garminGpx({ kind, id }, { cfg, fetchImpl }) {
  const template = cfg.garmin[kind];
  if (!template) throw new ImportError('not_configured', 501);
  const res = await request(template.replace('{id}', id), { cfg, fetchImpl, headers: { Accept: 'application/gpx+xml' } });
  if (res.status === 200) return readGpx(res, cfg.maxBytes);
  if (res.status === 404) throw new ImportError('not_found', 404);
  if (res.status === 429) throw new ImportError('rate_limit', 429);
  // Redirección al inicio de sesión, 401 o 403: ruta privada o acceso automático bloqueado.
  if (res.status < 500) throw new ImportError('blocked');
  throw new ImportError('upstream');
}
