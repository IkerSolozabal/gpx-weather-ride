// Preproducción en Cloudflare Workers (ver wrangler.jsonc): la web de dist/ la sirve Cloudflare
// directamente; aquí solo llegan las peticiones a /api/.
import { createHandler } from './app.js';
import { loadServerConfig } from './config.js';

let handler;

export default {
  fetch(request, env) {
    handler ??= createHandler(loadServerConfig(env));
    return handler(request);
  },
};
