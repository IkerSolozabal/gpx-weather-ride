// Campo para pegar el enlace de una ruta pública de Garmin Connect. Si no se puede leer,
// explica cómo descargar el GPX a mano.
import { t } from '../i18n.js';
import { fetchCourse, LinkError, parseCourseLink } from '../lib/garmin.js';

// Errores en los que descargar el GPX a mano es la salida.
const MANUAL = ['strava', 'activity', 'not_found', 'format', 'upstream', 'rate_limit'];

/**
 * @param {HTMLFormElement} form
 * @param {{base: string, onStart: () => void, onRoute: (route) => void, pickFile: () => void}} opts
 */
export function createRouteLink(form, { base, onStart, onRoute, pickFile }) {
  const $ = (id) => form.querySelector(`#${id}`);
  const input = $('link-url');
  let busy = null; // AbortController de la importación en curso
  let status = null; // clave de i18n, para poder cambiar de idioma

  function show(key) {
    status = key;
    const error = Boolean(key?.startsWith('err_link_'));
    $('link-submit').disabled = Boolean(busy);
    $('link-submit').classList.toggle('is-loading', Boolean(busy));
    $('link-status').textContent = key ? t(key) : '';
    $('link-status').classList.toggle('is-error', error);
    $('link-help').hidden = !(error && MANUAL.includes(key.slice('err_link_'.length)));
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  async function run() {
    if (busy) return;
    const current = new AbortController();
    try {
      const id = parseCourseLink(input.value);
      busy = current;
      onStart();
      show('linkLoading');
      const route = await fetchCourse(id, { base: new URL(base, location.href), signal: current.signal });
      busy = null;
      onRoute(route);
      input.value = '';
      show('linkDone');
    } catch (err) {
      if (err.name === 'AbortError') return;
      busy = null;
      if (!(err instanceof LinkError)) console.error(err);
      show(`err_link_${err instanceof LinkError ? err.code : 'format'}`);
      input.focus();
    }
  }

  form.hidden = false;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    run();
  });
  input.addEventListener('input', () => {
    if (busy) return;
    try {
      parseCourseLink(input.value);
      show('linkDetected');
    } catch {
      show(null); // todavía se está escribiendo: los errores, al pulsar el botón
    }
  });
  $('link-pick').addEventListener('click', pickFile);

  return {
    refresh: () => show(status),
    /** Se ha cargado otra ruta: la importación en curso ya no interesa. */
    cancel() {
      if (!busy) return;
      busy.abort();
      busy = null;
      show(null);
    },
  };
}
