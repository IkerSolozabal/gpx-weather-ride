// Campo para pegar un enlace de Strava o Garmin Connect. Pide el GPX al servicio de importación
// y, si no se puede, explica cómo descargarlo a mano.
import { t } from '../i18n.js';
import { parseRouteUrl } from '../lib/route-url.js';
import { fetchRouteGpx, importEndpoint, RouteImportError } from '../lib/route-import.js';

const PENDING = 'gwr.pendingLink'; // enlace a medias mientras se conecta Strava
const PROVIDERS = { strava: 'Strava', garmin: 'Garmin Connect' };

// Errores en los que descargar el GPX a mano no ayuda.
const NO_FALLBACK = ['invalid', 'unsupported', 'short', 'auth_required', 'network'];

/**
 * @param {HTMLFormElement} form
 * @param {{base: string, onGpx: (gpx: string) => string|null, onStart: () => void, pickFile: () => void}} opts
 *   `onGpx` carga la ruta y devuelve el código de error del GPX, o null si ha ido bien.
 */
export function createRouteLink(form, { base, onGpx, onStart, pickFile }) {
  const $ = (id) => form.querySelector(`#${id}`);
  const input = $('link-url');
  const endpoint = (path) => importEndpoint(base, path, location.href);
  let busy = null; // AbortController de la importación en curso
  let status = null; // {key, vars, error}: se guarda para poder cambiar de idioma
  let help = null; // {route, connect}

  function render() {
    $('link-submit').disabled = Boolean(busy);
    $('link-submit').classList.toggle('is-loading', Boolean(busy));
    $('link-status').textContent = status ? t(status.key, status.vars) : '';
    $('link-status').classList.toggle('is-error', Boolean(status?.error));
    if (status?.error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    $('link-connect').hidden = !help?.connect;
    $('link-help').hidden = !help || help.connect;
    if (help && !help.connect) {
      const provider = PROVIDERS[help.route.provider];
      $('link-steps').textContent = t(`linkSteps_${help.route.provider}`);
      $('link-open').textContent = t('linkOpen', { provider });
      $('link-open').href = help.route.url;
    }
  }

  function show(key, vars = {}, error = false) {
    status = key ? { key, vars, error } : null;
    render();
  }

  function fail(code, route) {
    const connect = code === 'auth_required';
    const fallback = route && !NO_FALLBACK.includes(code);
    help = connect || fallback ? { route, connect } : null;
    if (connect) $('link-account').hidden = true;
    show(`err_link_${code}`, { provider: route ? PROVIDERS[route.provider] : '' }, !connect);
  }

  /** Reconoce el enlace; si no vale, enseña por qué. */
  function parse() {
    try {
      return parseRouteUrl(input.value);
    } catch (err) {
      // Las actividades de Strava sí se pueden descargar a mano.
      const id = err.code === 'strava_activity' && input.value.match(/activities\/(\d+)/)?.[1];
      fail(err.code, id ? { provider: 'strava', url: `https://www.strava.com/activities/${id}` } : null);
      return null;
    }
  }

  async function run() {
    if (busy) return;
    help = null;
    const route = parse();
    if (!route) return input.focus();
    const current = new AbortController();
    busy = current;
    onStart();
    show('linkLoading', { provider: PROVIDERS[route.provider] });
    try {
      const gpx = await fetchRouteGpx(endpoint('route'), route.url, { signal: current.signal });
      busy = null;
      if (onGpx(gpx)) return fail('bad_gpx', route);
      input.value = '';
      show('linkDone', { provider: PROVIDERS[route.provider] });
      if (route.provider === 'strava') $('link-account').hidden = false;
    } catch (err) {
      if (err.name === 'AbortError') return;
      busy = null;
      if (!(err instanceof RouteImportError)) console.error(err);
      fail(err instanceof RouteImportError ? err.code : 'upstream', route);
    }
  }

  function connect() {
    try {
      sessionStorage.setItem(PENDING, input.value);
    } catch {
      /* sin almacenamiento: al volver habrá que pegar el enlace otra vez */
    }
    location.assign(endpoint('strava/login'));
  }

  async function disconnect() {
    try {
      const res = await fetch(endpoint('strava/logout'), { method: 'POST', credentials: 'include' });
      if (!res.ok) throw new Error(res.status);
      $('link-account').hidden = true;
      help = null;
      show('linkDisconnected');
    } catch {
      fail('network');
    }
  }

  /** Vuelta de Strava (?strava=ok|denied|error): sigue con el enlace que se había pegado. */
  function resume() {
    const params = new URLSearchParams(location.search);
    const result = params.get('strava');
    if (!result) return;
    params.delete('strava');
    const query = params.toString();
    history.replaceState(null, '', location.pathname + (query ? `?${query}` : '') + location.hash);
    try {
      input.value = sessionStorage.getItem(PENDING) || '';
      sessionStorage.removeItem(PENDING);
    } catch {
      /* sin almacenamiento */
    }
    if (result !== 'ok') return show(result === 'denied' ? 'err_link_denied' : 'err_link_oauth', {}, true);
    if (input.value) return run();
    show('linkConnected');
  }

  async function checkAccount() {
    try {
      const res = await fetch(endpoint('status'), { credentials: 'include' });
      $('link-account').hidden = !(await res.json()).strava.connected;
    } catch {
      /* sin conexión o servicio parado: se verá al importar */
    }
  }

  form.hidden = false;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    run();
  });
  input.addEventListener('input', () => {
    if (busy) return;
    help = null;
    try {
      const { provider, kind } = parseRouteUrl(input.value);
      show('linkDetected', { provider: PROVIDERS[provider], kind: t(`linkKind_${kind}`) });
    } catch {
      show(null); // todavía se está escribiendo: los errores, al pulsar el botón
    }
  });
  $('link-connect').addEventListener('click', connect);
  $('link-disconnect').addEventListener('click', disconnect);
  $('link-pick').addEventListener('click', pickFile);
  render();
  checkAccount();
  resume();

  return {
    refresh: render,
    /** Se ha cargado otra ruta: la importación en curso ya no interesa. */
    cancel() {
      if (!busy) return;
      busy.abort();
      busy = null;
      show(null);
    },
  };
}
