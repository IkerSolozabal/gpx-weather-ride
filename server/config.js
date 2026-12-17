/** Configuración del servicio de importación, desde variables de entorno (ver .env.import.example). */

const url = (value, fallback) => (value || fallback).replace(/\/+$/, '');

/** Plantilla con {id}; vacía = no se consulta Garmin. */
function template(env, name) {
  const value = env[name] || '';
  if (value && !(value.startsWith('https://') && value.includes('{id}'))) throw new Error(`${name} tiene que empezar por https:// y contener {id}`);
  return value;
}

export function loadServerConfig(env = process.env) {
  const appUrl = new URL(env.IMPORT_APP_URL || 'http://localhost:5173/app/');
  const publicUrl = `${url(env.IMPORT_PUBLIC_URL, new URL('/api', appUrl).href)}/`;
  const secret = env.IMPORT_SESSION_SECRET || '';
  const clientId = env.STRAVA_CLIENT_ID || '';
  const clientSecret = env.STRAVA_CLIENT_SECRET || '';
  const hasStrava = Boolean(clientId && clientSecret);
  if (hasStrava && secret.length < 32) throw new Error('IMPORT_SESSION_SECRET tiene que tener al menos 32 caracteres (openssl rand -hex 32)');

  return Object.freeze({
    port: Number(env.PORT) || 8787,
    appUrl: appUrl.href,
    publicUrl,
    basePath: new URL(publicUrl).pathname,
    secureCookies: publicUrl.startsWith('https://'),
    secret,
    maxBytes: (Number(env.GPX_MAX_FILE_MB) || 10) * 1024 * 1024,
    timeoutMs: (Number(env.IMPORT_TIMEOUT_S) || 15) * 1000,
    strava: Object.freeze({
      enabled: hasStrava,
      clientId,
      clientSecret,
      apiUrl: url(env.STRAVA_API_URL, 'https://www.strava.com/api/v3'),
      oauthUrl: url(env.STRAVA_OAUTH_URL, 'https://www.strava.com/oauth'),
    }),
    garmin: Object.freeze({
      course: template(env, 'GARMIN_COURSE_GPX_URL'),
      activity: template(env, 'GARMIN_ACTIVITY_GPX_URL'),
    }),
  });
}
