// Společné funkce: DOM, data a časy, volání API (i nahrávání s průběhem), stav appky, oznámení, spodní panel.

// ---------- stav ----------
// Všechny appky na app.makuderovi.cz sdílí localStorage, proto klíče s předponou „1se:“.
export const LS = {
  get: (k, d = null) => { try { const v = localStorage.getItem('1se:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('1se:' + k, JSON.stringify(v)); } catch { /* soukromý režim */ } },
  del: (k) => { try { localStorage.removeItem('1se:' + k); } catch { /* nic */ } },
};

export const state = { today: null, projects: [], reminder: { enabled: true, hour: 20 }, push: { key: '', devices: 0 } };
export const projectById = (id) => state.projects.find((p) => p.id === Number(id)) || null;

// ---------- DOM ----------
const SVG = new Set(['svg', 'path', 'circle', 'rect', 'polyline', 'line']);
export function h(tag, attrs, ...children) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.setAttribute('class', v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), sv);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Nahradí obsah prvku (pole se rozbalí, null / false se vynechá – jako u h()). */
export function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7',
  x: 'M6 6l12 12M18 6L6 18',
  edit: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
  trash: 'M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1',
  play: 'M7 4.5v15l12.5-7.5z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6z',
  next: 'M5 4.5v15l10-7.5zM19 5v14',
  prev: 'M19 4.5v15L9 12zM5 5v14',
  timer: 'M10 2h4M12 14l3-3M12 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16',
  video: 'M3 6h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H3zM17 10l4-2.5v9L17 14',
  web: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18',
  copy: 'M9 9h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2zM5 15H4a1 1 0 0 1-1-1V5a2 2 0 0 1 2-2h9a1 1 0 0 1 1 1v1',
  download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
  todo: 'M4 4h16v16H4zM8 12.5l2.5 2.5L16 9.5',
  repeat: 'M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
  dumbbell: 'M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  up: 'M12 19V5M5 12l7-7 7 7',
  down: 'M12 5v14M19 12l-7 7-7-7',
  back: 'M15 18l-6-6 6-6',
  fwd: 'M9 18l6-6-6-6',
  sound: 'M4 9h4l5-4v14l-5-4H4zM17 9a4 4 0 0 1 0 6',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6',
  cart: 'M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2M18 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  book: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  print: 'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z',
  chat: 'M21 12a8 8 0 0 1-11.8 7L3 21l2-6.2A8 8 0 1 1 21 12z',
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  pot: 'M4 10h16v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3zM2 10h20M9 6V4M15 6V4M12 6V3',
  minus: 'M5 12h14',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  move: 'M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  paste: 'M9 4h6v3H9zM8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2',
  open: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  film: 'M4 3h16v18H4zM8 3v18M16 3v18M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4',
  share: 'M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13',
  camera: 'M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  flame: 'M12 22a7 7 0 0 0 7-7c0-4-3-6-4-9-1 2-2 3-4 4 0-2-1-4-2-6-2 3-4 6-4 11a7 7 0 0 0 7 7z',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  image: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
};
export const icon = (name, cls = 'ic') => h('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: ICONS[name] }));

// ---------- data a časy (data jako řetězce YYYY-MM-DD) ----------
const ud = (s) => new Date(s + 'T00:00:00Z');
export const DAYS = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
export const DAYS_LONG = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
export const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
export const addDays = (s, n) => { const d = ud(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((ud(b) - ud(a)) / 86400000);
export const dow = (s) => ud(s).getUTCDay();
/** Pondělí týdne, do kterého den patří. */
export const weekStart = (s) => addDays(s, -((dow(s) + 6) % 7));
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const today = () => state.today || localToday();
export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** „9. 11.“, s rokem jen mimo letošek */
export function fmtDate(s, withYear = null) {
  const d = ud(s);
  const y = withYear ?? d.getUTCFullYear() !== ud(today()).getUTCFullYear();
  return `${d.getUTCDate()}. ${d.getUTCMonth() + 1}.${y ? ' ' + d.getUTCFullYear() : ''}`;
}
export const fmtDayShort = (s) => `${DAYS[dow(s)]} ${fmtDate(s)}`;
export const fmtDayLong = (s) => `${DAYS_LONG[dow(s)]} ${fmtDate(s)}`;
/** Dnes / Zítra / Včera / středa 11. 11. */
export function relDay(s) {
  const n = daysBetween(today(), s);
  if (n === 0) return 'Dnes';
  if (n === 1) return 'Zítra';
  if (n === -1) return 'Včera';
  return cap(Math.abs(n) <= 6 ? fmtDayLong(s) : fmtDayShort(s));
}
export const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
/** 75 → „1:15“, 5 → „0:05“; s hodinami „1:02:03“. */
export function clock(sec) {
  const s = Math.max(0, Math.round(sec));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}
/** Velikost souboru: „1,2 MB“, „3,4 GB“. */
export function fmtBytes(b) {
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} kB`;
  const mb = b / 1024 / 1024;
  return mb < 1024 ? `${mb.toLocaleString('cs', { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB` : `${(mb / 1024).toLocaleString('cs', { maximumFractionDigits: 1 })} GB`;
}

// ---------- API ----------
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
// '/api/plan?from=…' → 'server/index.php?r=/api/plan&from=…' (na WEDOS musí API běžet přes skutečný soubor)
export const apiUrl = (path) => { const [p, q] = path.split('?'); return `server/index.php?r=${encodeURIComponent(p)}${q ? '&' + q : ''}`; };
let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };
// hosting (WEDOS) je občas na chvilku nedostupný – načítání (GET) se pak po chvilce zopakuje, ukládání ne (nic dvakrát)
const RETRY_STATUS = new Set([502, 503, 504]);
const RETRY_WAIT = [700, 1800];
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function api(path, { method = 'GET', body } = {}) {
  let r;
  for (let attempt = 0; ; attempt++) {
    try {
      r = await fetch(apiUrl(path), {
        method, credentials: 'same-origin',
        headers: body ? { 'content-type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (method === 'GET' && attempt < RETRY_WAIT.length && navigator.onLine !== false) { await pause(RETRY_WAIT[attempt]); continue; }
      throw new ApiError(0, 'Bez připojení k internetu');
    }
    if (method === 'GET' && RETRY_STATUS.has(r.status) && attempt < RETRY_WAIT.length) { await pause(RETRY_WAIT[attempt]); continue; }
    break;
  }
  let data = null;
  try { data = await r.json(); } catch { /* prázdná odpověď */ }
  if (r.status === 401 && path !== '/api/login') { onUnauthorized(); throw new ApiError(401, 'Nepřihlášeno'); }
  if (!r.ok) throw new ApiError(r.status, data?.error || (RETRY_STATUS.has(r.status) ? `Server na WEDOS je teď nedostupný (chyba ${r.status}) – zkus to za chvíli` : `Chyba ${r.status}`));
  return data;
}

export async function loadBootstrap() {
  const b = await api('/api/bootstrap');
  state.today = b.today;
  state.projects = b.projects;
  state.reminder = b.reminder;
  state.push = b.push;
  return b;
}

/**
 * Nahrání souboru(ů) s průběhem (fetch průběh odesílání neumí). form = FormData, onProgress(0…1).
 * Chyby stejně jako api(): ApiError se stavem a českou zprávou.
 */
export function apiUpload(path, form, { onProgress = null, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', apiUrl(path));
    x.withCredentials = true;
    x.responseType = 'json';
    if (onProgress) x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    x.onload = () => {
      const data = x.response;
      if (x.status === 401) { onUnauthorized(); reject(new ApiError(401, 'Nepřihlášeno')); return; }
      if (x.status < 200 || x.status >= 300) {
        reject(new ApiError(x.status, data?.error || (x.status === 413 ? 'Video je na server moc velké' : RETRY_STATUS.has(x.status)
          ? `Server na WEDOS je teď nedostupný (chyba ${x.status}) – zkus to za chvíli` : `Chyba ${x.status}`)));
        return;
      }
      resolve(data);
    };
    x.onerror = () => reject(new ApiError(0, 'Bez připojení k internetu'));
    x.onabort = () => reject(new ApiError(0, 'Zrušeno'));
    if (signal) signal.addEventListener('abort', () => x.abort());
    x.send(form);
  });
}

// ---------- oznámení dole ----------
let toastTimer;
export function toast(msg, action = null) {
  let t = document.getElementById('toast');
  if (!t) {
    t = h('div', { id: 'toast', role: 'status' });
    document.body.append(t);
  }
  t.replaceChildren(h('span', null, msg));
  for (const a of [action].flat().filter(Boolean)) t.append(h('button', { type: 'button', onclick: () => { t.hidden = true; a.run(); } }, a.label));
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 6000 : 2800);
}
export function errorToast(e) {
  if (e?.status === 401) return;
  toast(e?.message || 'Něco se nepovedlo');
}

// ---------- spodní panel ----------
const $sheet = document.getElementById('sheet');
let sheetOnDismiss = null;
/** Otevře panel s obsahem. onDismiss se zavolá při zavření klepnutím vedle nebo Esc. */
export function openSheet(content, { onDismiss = null, label = '', wide = false } = {}) {
  sheetOnDismiss = onDismiss;
  $sheet.setAttribute('aria-label', label);
  $sheet.classList.toggle('wide', wide);
  $sheet.replaceChildren(content);
  if (!$sheet.open) $sheet.showModal();
  $sheet.scrollTop = 0;
}
export function closeSheet() {
  sheetOnDismiss = null;
  if ($sheet.open) $sheet.close();
}
export const sheetOpen = () => $sheet.open;
async function dismissSheet() {
  const fn = sheetOnDismiss;
  sheetOnDismiss = null;
  if (fn) {
    try { if (await fn() === false) { sheetOnDismiss = fn; return; } } catch (e) { errorToast(e); }
  }
  if ($sheet.open) $sheet.close();
}
$sheet.addEventListener('cancel', (e) => { e.preventDefault(); dismissSheet(); });
$sheet.addEventListener('click', (e) => { if (e.target === $sheet) dismissSheet(); });

/** Hlavička panelu: nadpis vlevo, tlačítka a zavření vpravo. */
export function sheetHead(title, ...buttons) {
  return h('div', { class: 'sheet-head sticky' }, h('h2', null, title), ...buttons,
    h('button', { class: 'iconbtn small', type: 'button', 'aria-label': 'Zavřít', onclick: closeSheet }, icon('x')));
}

/** Textové pole, které roste s obsahem. */
export function autoGrow(el) {
  const fit = () => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; };
  el.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return el;
}

/** Zkopírovat text do schránky (i bez oprávnění – přes skryté pole). */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } }, text);
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Stáhnout text jako soubor. */
export function downloadText(name, text, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Odkaz otevřený v novém okně. */
export const extLink = (url, label, cls = 'btn') => h('a', { class: cls, href: url, target: '_blank', rel: 'noopener' }, label);

/** Krátké potvrzení (Ano / Ne) ve spodním panelu. */
export function confirmSheet(title, text, { yes = 'Ano', no = 'Zrušit', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet(h('div', null, sheetHead(title), text ? h('p', { class: 'secondary' }, text) : null,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => finish(true) }, yes),
        h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, no))), { onDismiss: () => { finish(false); } });
  });
}

/** Odložené volání (např. ukládání při psaní). */
export function debounce(fn, ms) {
  let t = null;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => { t = null; fn(...a); }, ms); };
  d.flush = (...a) => { if (t) { clearTimeout(t); t = null; return fn(...a); } return null; };
  return d;
}


