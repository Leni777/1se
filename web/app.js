// Appka 1se: každý den vteřina videa pro každé dítě (projekt), kalendář vteřin a sestřih za měsíc / rok.
// Stříhání i sestřih běží v prohlížeči (media.js), server jen ukládá hotové vteřiny. Bez sestavování (čisté ES moduly).
import { api, closeSheet, h, loadBootstrap, setUnauthorizedHandler, sheetOpen, state } from './lib.js';
import { onRefresh } from './ui.js';
import { viewHome } from './home.js';
import { viewProject } from './project.js';
import { viewCompile } from './compile.js';
import { viewSettings, viewTrash } from './settings.js';
import { refreshPush } from './push.js';

const $app = document.getElementById('app');

// ---------- přihlášení ----------
function showLogin() {
  closeSheet();
  // skryté jméno jen pro správce hesel v prohlížeči: heslo se uloží jako uživatel „leni“. Všechny appky na
  // app.makuderovi.cz jsou pro prohlížeč jedna adresa – bez jména by heslo přiřadil k jinému účtu (admin) a přepsal ho.
  const user = h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'leni', tabindex: -1, 'aria-hidden': 'true', class: 'vh' });
  const input = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'Heslo' });
  const err = h('p', { class: 'small bad', role: 'alert' });
  const form = h('form', {
    class: 'card login',
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      try {
        await api('/api/login', { method: 'POST', body: { password: input.value } });
        await start();
      } catch (x) { err.textContent = x.message; }
    },
  },
  h('div', { class: 'brand' }, h('img', { src: 'icon.svg', alt: '', width: 40, height: 40 }), h('h1', null, '1se')),
  user,
  h('label', { class: 'field' }, h('span', { class: 'label' }, 'Heslo'), input),
  err,
  h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'submit' }, 'Přihlásit')));
  $app.replaceChildren(form);
  input.focus();
}
setUnauthorizedHandler(showLogin);

// ---------- router ----------
// #/                    projekty
// #/p/<id>[/<yyyy-mm>]  kalendář projektu
// #/sestrih/<id>        sestřih
// #/nastaveni, #/kos
const routes = { '': viewHome, p: viewProject, sestrih: viewCompile, nastaveni: viewSettings, kos: viewTrash };
let current = null;
let autoRetry = null;
let cleanup = null;

function parseHash() {
  const [, name = '', ...rest] = (location.hash || '#/').split('/');
  return { name: decodeURIComponent(name), args: rest.map(decodeURIComponent) };
}

let renderSeq = 0;  // pořadí překreslení: výsledek staršího (pomalejšího) se zahodí, když mezitím začalo novější
async function render({ quiet = false } = {}) {
  const seq = ++renderSeq;
  const { name, args } = parseHash();
  const view = routes[name] || viewHome;
  const prev = current;
  current = { name: name in routes ? name : '', key: args.join('/') };
  if (cleanup && !(quiet && prev?.name === current.name && prev?.key === current.key)) { try { cleanup(); } catch { /* nic */ } cleanup = null; }
  if (!quiet) $app.classList.add('loading');
  const y = window.scrollY;
  try {
    const content = await view(args, { setCleanup: (fn) => { if (seq === renderSeq) cleanup = fn; else try { fn(); } catch { /* nic */ } }, quiet });
    // mezitím se přepnulo jinam (jiná stránka, obnovení): starší pomalejší načtení by přepsalo novou stránku – zahodit
    if (seq !== renderSeq) return;
    if (content === undefined) return;  // stránka se vykreslila sama
    $app.replaceChildren(...[content].flat().filter((x) => x != null && x !== false));
    clearTimeout(autoRetry);
    window.scrollTo(0, quiet ? y : 0);
  } catch (e) {
    if (e.status === 401 || seq !== renderSeq) return;
    // výpadek serveru (WEDOS 50x) nebo sítě: zkoušet samo každých 10 s, dokud to nenaskočí
    const down = e.status === 0 || e.status >= 500;
    clearTimeout(autoRetry);
    if (down) autoRetry = setTimeout(() => render({ quiet: true }), 10000);
    $app.replaceChildren(h('div', { class: 'banner', role: 'alert' },
      down ? 'Server teď neodpovídá (výpadek na WEDOS nebo bez signálu) – zkouším to znovu každých 10 vteřin…' : 'Nepodařilo se načíst data: ',
      down ? h('span', { class: 'small secondary' }, ` (${e.message})`) : e.message,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => { clearTimeout(autoRetry); render(); } }, 'Zkusit hned'))));
  } finally {
    if (seq === renderSeq) $app.classList.remove('loading');
  }
}
/** Překreslí aktuální stránku po změně (bez blikání a skákání nahoru). */
const refresh = async () => {
  try { await loadBootstrap(); } catch { /* offline – překreslí se se starým stavem */ }
  return render({ quiet: true });
};
onRefresh(refresh);
window.addEventListener('hashchange', () => { closeSheet(); render(); });

// po návratu do appky (např. druhý den ráno) načíst znovu, ať sedí „dnes“ a co přibylo na jiném zařízení
let hiddenAt = 0;
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > 3 * 60 * 1000 && !sheetOpen() && !document.body.classList.contains('busy')) refresh();
});

// klepnutí na připomínku, když je appka otevřená
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open' && e.data.url) {
    const hash = new URL(e.data.url).hash || '#/';
    if (location.hash !== hash) location.hash = hash;
    else refresh();
  }
});

// ---------- start ----------
async function start() {
  try {
    await loadBootstrap();
  } catch (e) {
    if (e.status === 401) return;
    const down = e.status === 0 || e.status >= 500;
    clearTimeout(autoRetry);
    if (down) autoRetry = setTimeout(start, 10000);
    $app.replaceChildren(h('div', { class: 'banner', role: 'alert' }, down ? 'Server teď neodpovídá – zkouším to znovu každých 10 vteřin… ' : 'Nepodařilo se spojit se serverem: ', e.message,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: start }, 'Zkusit znovu'))));
    return;
  }
  await render();
  refreshPush();
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
start();
export { refresh, state };
