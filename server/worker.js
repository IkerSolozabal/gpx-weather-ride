/**
 * Intermediario para leer rutas públicas de Garmin Connect, en Cloudflare Workers (wrangler.jsonc)
 * y en `npm run dev`. Hace falta porque Garmin no permite leer su página desde otra web (CORS).
 *
 *   GET /api/garmin/course/<id>   La página para incrustar de esa ruta, tal cual
 *
 * Es la página que Garmin ofrece para poner rutas públicas en otras webs: sin sesión ni claves.
 * El recorrido lo extrae el navegador (web/js/lib/garmin.js). No guarda ni registra nada.
 */

const TIMEOUT_MS = 15_000;

const reply = (status, body = null) =>
  new Response(body, {
    status,
    headers: {
      // Como texto: es una página ajena y no debe ejecutarse en este dominio.
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      // Datos públicos y sin cookies: también puede pedirlos la web de producción.
      'Access-Control-Allow-Origin': '*',
    },
  });

export async function handle(request, fetchImpl = fetch) {
  const id = new URL(request.url).pathname.match(/^\/api\/garmin\/course\/(\d{1,20})$/)?.[1];
  if (!id) return reply(404);
  if (request.method !== 'GET') return reply(405);
  let res;
  try {
    res = await fetchImpl(`https://connect.garmin.com/embed/course/${id}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 300 } }, // Cloudflare: no repetir la misma consulta en 5 min
    });
  } catch {
    return reply(504);
  }
  if (res.status === 200) return reply(200, res.body);
  return reply([404, 429].includes(res.status) ? res.status : 502);
}

export default { fetch: (request) => handle(request) };
