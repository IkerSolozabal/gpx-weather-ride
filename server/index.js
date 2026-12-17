// Arranque del servicio de importación: `npm run import` (en desarrollo lo incluye `npm run dev`).
import { createServer } from 'node:http';
import { createHandler } from './app.js';
import { loadServerConfig } from './config.js';

const cfg = loadServerConfig();
const server = createServer(createHandler(cfg));
server.listen(cfg.port, () => {
  const garmin = cfg.garmin.course || cfg.garmin.activity;
  console.log(`Importación en ${cfg.publicUrl} (puerto ${cfg.port}) · Strava: ${cfg.strava.enabled ? 'sí' : 'sin configurar'} · Garmin: ${garmin ? 'sí' : 'sin configurar'}`);
});
// `docker stop` envía SIGTERM; como proceso 1 del contenedor, Node no termina solo.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
