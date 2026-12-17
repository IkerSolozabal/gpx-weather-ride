/**
 * Rutas públicas de Garmin Connect a partir de su enlace. Garmin no tiene API pública para esto:
 * se lee la página que ofrece para incrustar rutas en otras webs, que lleva el recorrido completo.
 * Si Garmin cambia esa página hay que ajustar parseCoursePage.
 */

export class LinkError extends Error {
  /** @param {string} code Cada uno tiene su texto `err_link_*` en i18n.js. */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Primera URL del texto: al compartir desde el móvil el enlace suele venir con una frase delante. */
function findUrl(text) {
  const clean = String(text ?? '').trim();
  const candidate = clean.match(/https?:\/\/[^\s<>"']+/i)?.[0] ?? (/^[\w-]+(\.[\w-]+)+\//.test(clean) ? `https://${clean.split(/\s/)[0]}` : '');
  try {
    return new URL(candidate);
  } catch {
    throw new LinkError('invalid');
  }
}

/** Identificador de la ruta de un enlace de Garmin Connect (…/app/course/123, …/modern/course/123…). */
export function parseCourseLink(text) {
  const { hostname, pathname } = findUrl(text);
  if (/(^|\.)strava\.(com|app\.link)$/.test(hostname)) throw new LinkError('strava');
  if (hostname !== 'connect.garmin.com') throw new LinkError('unsupported');
  const m = pathname.match(/\/(course|activity)\/(?:embed\/)?(\d{1,20})(?:\/|$)/);
  if (!m) throw new LinkError('unsupported');
  if (m[1] === 'activity') throw new LinkError('activity');
  return m[2];
}

/**
 * Extrae el recorrido de la página de Garmin.
 * @returns {{name: string|null, points: {lat:number, lon:number, ele:number|null}[]}} Como parseGpx.
 */
export function parseCoursePage(html) {
  let name = null;
  let geo;
  try {
    // Los datos van en trozos: <script>self.__next_f.push([1,"…"])</script>, cada uno una cadena JSON.
    const data = html
      .split('self.__next_f.push([1,')
      .slice(1)
      .map((s) => JSON.parse(s.slice(0, s.indexOf('])</script>'))))
      .join('');
    const key = '"geoPoints":';
    const start = data.indexOf(`${key}[`) + key.length;
    geo = JSON.parse(data.slice(start, data.indexOf(']', start) + 1));
    const quoted = data.match(/"courseName":("(?:[^"\\]|\\.)*")/);
    if (quoted) name = JSON.parse(quoted[1]).trim() || null;
  } catch {
    throw new LinkError('format');
  }
  const valid = geo.filter((p) => Math.abs(p?.latitude) <= 90 && Math.abs(p?.longitude) <= 180);
  if (valid.length < 2) throw new LinkError('format');
  // Sin altitud Garmin pone 0 en todos: se deja vacía y la app la pide a Open-Meteo.
  const hasEle = valid.some((p) => p.elevation);
  return { name, points: valid.map((p) => ({ lat: p.latitude, lon: p.longitude, ele: hasEle && Number.isFinite(p.elevation) ? p.elevation : null })) };
}

/** Pide la ruta al intermediario (server/worker.js). `base` es ROUTE_IMPORT_URL, ya absoluta. */
export async function fetchCourse(id, { base, signal, fetchImpl = globalThis.fetch }) {
  let res;
  let html;
  try {
    res = await fetchImpl(new URL(`garmin/course/${id}`, base).href, { signal });
    html = await res.text();
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new LinkError('network');
  }
  if (res.status === 404) throw new LinkError('not_found');
  if (res.status === 429) throw new LinkError('rate_limit');
  if (!res.ok) throw new LinkError('upstream');
  return parseCoursePage(html);
}
