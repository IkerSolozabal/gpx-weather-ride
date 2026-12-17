// Prueba la web y el intermediario en el motor de Cloudflare Workers (`wrangler dev`). Lo ejecuta la CI.
// No consulta Garmin: solo lo que responde el Worker por sí mismo.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const WEB = 'http://127.0.0.1:8787';
const wrangler = spawn('npx', ['--yes', 'wrangler@4.175.0', 'dev', '--ip', '127.0.0.1', '--port', '8787'], {
  stdio: ['ignore', 'inherit', 'inherit'],
  detached: true, // para poder parar también a workerd
});
const get = (path, init) => fetch(WEB + path, init);

try {
  for (let i = 0; !(await get('/app/').then((r) => r.ok, () => false)); i++) {
    if (i > 90) throw new Error('wrangler dev no ha arrancado');
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.match(await (await get('/app/')).text(), /noindex/);
  assert.match(await (await get('/config.js')).text(), /"importApiUrl": "\.\.\/api\/"/);
  assert.equal((await get('/no-existe')).status, 404);
  assert.equal((await get('/api/garmin/course/1', { method: 'POST' })).status, 405);
  const bad = await get('/api/otra');
  assert.equal(bad.status, 404);
  assert.equal(bad.headers.get('access-control-allow-origin'), '*');
  console.log('Worker: todo correcto');
} finally {
  process.kill(-wrangler.pid);
}
