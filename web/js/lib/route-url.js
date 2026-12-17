/**
 * Reconoce los enlaces de rutas que se pueden importar (Strava y Garmin Connect).
 * Lo usan la app, para avisar al momento, y el servidor (server/), que nunca pide la URL
 * que llega del navegador: solo se queda con el proveedor, el tipo y el identificador numérico.
 */

export class RouteUrlError extends Error {
  /** @param {'invalid'|'unsupported'|'short'|'strava_activity'} code */
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const STRAVA_HOSTS = ['strava.com', 'www.strava.com', 'm.strava.com'];
const GARMIN_HOSTS = ['connect.garmin.com'];
const STRAVA_SHORT = ['strava.app.link'];

/** Primera URL del texto: al compartir desde el móvil el enlace suele venir con una frase delante. */
function findUrl(text) {
  const clean = String(text ?? '').trim();
  const withScheme = clean.match(/https?:\/\/[^\s<>"']+/i);
  const candidate = withScheme ? withScheme[0] : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(clean) ? `https://${clean.split(/\s/)[0]}` : null;
  if (!candidate) throw new RouteUrlError('invalid');
  try {
    return new URL(candidate);
  } catch {
    throw new RouteUrlError('invalid');
  }
}

/**
 * @param {string} text Enlace pegado por el usuario.
 * @returns {{provider: 'strava'|'garmin', kind: 'route'|'course'|'activity', id: string, url: string}}
 *   `id` es texto: los de Strava no caben en un Number. `url` es la dirección normalizada.
 */
export function parseRouteUrl(text) {
  const { hostname, pathname } = findUrl(text);
  const host = hostname.toLowerCase();

  if (STRAVA_SHORT.includes(host)) throw new RouteUrlError('short');

  if (STRAVA_HOSTS.includes(host)) {
    const m = pathname.match(/^\/(routes|activities)\/(\d{1,20})(?:\/|$)/);
    if (!m) throw new RouteUrlError('unsupported');
    if (m[1] === 'activities') throw new RouteUrlError('strava_activity');
    return { provider: 'strava', kind: 'route', id: m[2], url: `https://www.strava.com/routes/${m[2]}` };
  }

  if (GARMIN_HOSTS.includes(host)) {
    // /modern/course/1, /app/course/1, /course/1 y lo mismo con activity.
    const m = pathname.match(/^\/(?:(?:modern|app)\/)?(course|activity)\/(\d{1,20})(?:\/|$)/);
    if (!m) throw new RouteUrlError('unsupported');
    return { provider: 'garmin', kind: m[1], id: m[2], url: `https://connect.garmin.com/app/${m[1]}/${m[2]}` };
  }

  throw new RouteUrlError('unsupported');
}
