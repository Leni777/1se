// Projekt (jedno dítě): kalendář měsíce s náhledy vteřin, přehrání měsíce, detail vteřiny, nastavení projektu.
import {
  MONTHS, addDays, api, apiUrl, cap, closeSheet, confirmSheet, dow, errorToast, fmtBytes, fmtDate, fmtDayLong, h, icon, loadBootstrap,
  openSheet, plural, projectById, relDay, sheetHead, state, toast,
} from './lib.js';
import { actionSheet, deleteWithUndo, formSheet, refreshView } from './ui.js';
import { addClips, byDaysToggle, onlyVideosToggle } from './add.js';

export const clipUrl = (id) => apiUrl(`/api/clips/${id}/video`);
export const thumbUrl = (id) => apiUrl(`/api/clips/${id}/thumb`);
const DOW_HEAD = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'];
export const ORIENT = { landscape: 'Na šířku (16:9)', portrait: 'Na výšku (9:16)', square: 'Čtverec (1:1)' };
const COLORS = ['#c2185b', '#7b4fd6', '#1f6fd1', '#00897b', '#2e7d32', '#e08600'];

const monthOf = (d) => d.slice(0, 7);
const monthEnd = (m) => addDays(`${addMonth(m, 1)}-01`, -1);
export function addMonth(m, n) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}
export const monthName = (m) => `${cap(MONTHS[Number(m.slice(5)) - 1])} ${m.slice(0, 4)}`;

/** Věk k danému dni: „2 roky a 3 měsíce“, „8 měsíců“, „3 týdny“, „den narození“. */
export function ageText(birth, day) {
  if (!birth || day < birth) return '';
  const [by, bm, bd] = birth.split('-').map(Number);
  const [y, m, d] = day.split('-').map(Number);
  let months = (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
  if (months < 1) {
    const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(by, bm - 1, bd)) / 86400000);
    if (days === 0) return 'den narození';
    if (days < 14) return `${days} ${plural(days, 'den', 'dny', 'dní')}`;
    const w = Math.floor(days / 7);
    return `${w} ${plural(w, 'týden', 'týdny', 'týdnů')}`;
  }
  const yrs = Math.floor(months / 12);
  months %= 12;
  const ys = yrs ? `${yrs} ${plural(yrs, 'rok', 'roky', 'let')}` : '';
  const ms = months ? `${months} ${plural(months, 'měsíc', 'měsíce', 'měsíců')}` : '';
  return ys && ms ? `${ys} a ${ms}` : ys || ms;
}

// ---------- kalendář ----------
export async function viewProject([id, month], { quiet }) {
  if (!quiet || !projectById(id)) await loadBootstrap();
  const p = projectById(id);
  if (!p) return h('div', { class: 'banner' }, 'Projekt neexistuje. ', h('a', { href: '#/' }, 'Zpět na přehled'));
  const td = state.today;
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : monthOf(td);
  const first = `${m}-01`;
  const last = monthEnd(m);
  const { clips } = await api(`/api/clips?project=${p.id}&from=${first}&to=${last}`);
  const byDay = new Map();
  for (const c of clips) {
    if (!byDay.has(c.day)) byDay.set(c.day, []);
    byDay.get(c.day).push(c);
  }
  const lead = (dow(first) + 6) % 7;
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'day blank', 'aria-hidden': 'true' }));
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const list = byDay.get(d) || [];
    const future = d > td;
    const num = Number(d.slice(8));
    const c = list[0];
    cells.push(h('button', {
      type: 'button',
      class: `day${list.length ? ' has' : ''}${d === td ? ' today' : ''}${future ? ' future' : ''}`,
      'data-day': d,
      disabled: future && !list.length ? true : null,
      'aria-label': `${fmtDayLong(d)}${list.length ? ` – ${list.length} ${plural(list.length, 'vteřina', 'vteřiny', 'vteřin')}` : ' – bez vteřiny'}`,
      onclick: () => (list.length ? clipSheet(clips, clips.indexOf(c), p) : addClips({ projectId: p.id, day: d })),
    },
    c && c.thumb ? h('img', { src: thumbUrl(c.id), alt: '', loading: 'lazy', decoding: 'async' }) : null,
    c && !c.thumb ? h('span', { class: 'nothumb' }, icon('video')) : null,
    h('span', { class: 'num' }, num),
    list.length > 1 ? h('span', { class: 'count' }, list.length) : null,
    !list.length && !future ? h('span', { class: 'plus' }, icon('plus', 'ic sm')) : null));
  }

  const daysSoFar = m === monthOf(td) ? Number(td.slice(8)) : m < monthOf(td) ? Number(last.slice(8)) : 0;
  const daysWith = [...byDay.keys()].length;
  const seconds = clips.reduce((a, c) => a + c.duration, 0);
  const prevM = addMonth(m, -1);
  const nextM = addMonth(m, 1);
  const canNext = nextM <= monthOf(td);
  const firstMonth = p.first_day ? monthOf(p.first_day) : monthOf(td);

  return [
    h('div', { class: 'pagehead' },
      h('a', { class: 'iconbtn small', href: '#/', 'aria-label': 'Zpět na přehled' }, icon('back')),
      h('div', { class: 'titles' }, h('h1', { class: 'ptitle', style: { '--c': p.color } }, h('span', { class: 'dot' }), p.name),
        h('span', { class: 'secondary small' }, `${p.clips} ${plural(p.clips, 'vteřina', 'vteřiny', 'vteřin')}`,
          p.streak > 1 ? [' · ', h('span', { class: 'streak' }, icon('flame', 'ic sm'), `${p.streak} ${plural(p.streak, 'den', 'dny', 'dní')} v řadě`)] : null)),
      h('a', { class: 'btn', href: `#/sestrih/${p.id}` }, icon('film'), h('span', { class: 'hide-narrow' }, 'Sestřih')),
      h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Nastavení projektu', onclick: () => projectForm(p) }, icon('gear'))),
    h('section', { class: 'card cal', style: { '--c': p.color } },
      h('div', { class: 'cal-head' },
        h('a', { class: `iconbtn small${m <= firstMonth ? ' disabled' : ''}`, href: `#/p/${p.id}/${prevM}`, 'aria-label': 'Předchozí měsíc' }, icon('back')),
        h('button', { type: 'button', class: 'month-btn', onclick: () => monthsSheet(p, m) }, h('h2', null, monthName(m)), icon('down', 'ic sm')),
        h('a', { class: `iconbtn small${canNext ? '' : ' disabled'}`, href: `#/p/${p.id}/${nextM}`, 'aria-label': 'Další měsíc' }, icon('fwd'))),
      h('div', { class: 'grid7 dows', 'aria-hidden': 'true' }, DOW_HEAD.map((d) => h('span', null, d))),
      h('div', { class: 'grid7 days' }, cells),
      h('div', { class: 'cal-foot' },
        h('span', { class: 'small secondary' }, daysSoFar ? `${daysWith} z ${daysSoFar} ${plural(daysSoFar, 'dne', 'dnů', 'dnů')}` : '',
          clips.length ? ` · ${clips.length} ${plural(clips.length, 'vteřina', 'vteřiny', 'vteřin')} (${seconds.toFixed(0)} s)` : ''),
        clips.length ? h('button', { type: 'button', class: 'btn small', onclick: () => playSheet(clips, p, monthName(m)) }, icon('play'), 'Přehrát měsíc') : null)),
    h('div', { class: 'actions center' },
      h('button', { type: 'button', class: 'btn primary big', onclick: () => addClips({ projectId: p.id }) }, icon('plus'), 'Přidat vteřinu')),
    h('div', { class: 'center-col' }, onlyVideosToggle('small'), byDaysToggle('small', false)),
  ];
}

/** Výběr měsíce: měsíce s vteřinami po rocích. */
async function monthsSheet(p, cur) {
  const { months } = await api(`/api/projects/${p.id}/months`).catch((e) => { errorToast(e); return { months: [] }; });
  const has = new Map(months.map((x) => [x.month, x]));
  const td = monthOf(state.today);
  const firstY = Number((months[0]?.month || td).slice(0, 4));
  const years = [];
  for (let y = Number(td.slice(0, 4)); y >= firstY; y--) years.push(y);
  openSheet(h('div', null, sheetHead('Vybrat měsíc'),
    years.map((y) => h('div', { class: 'year' }, h('h3', null, y),
      h('div', { class: 'months' }, Array.from({ length: 12 }, (_, i) => {
        const m = `${y}-${String(i + 1).padStart(2, '0')}`;
        const x = has.get(m);
        if (m > td) return h('span', { class: 'mcell future' }, MONTHS[i].slice(0, 3));
        return h('a', { class: `mcell${x ? ' has' : ''}${m === cur ? ' cur' : ''}`, href: `#/p/${p.id}/${m}` },
          h('span', null, MONTHS[i].slice(0, 3)), h('span', { class: 'small' }, x ? x.days : '–'));
      }))))), { label: 'Vybrat měsíc' });
}

// ---------- detail vteřiny ----------
export function clipSheet(list, idx, p) {
  const c = list[idx];
  const video = h('video', { class: 'clipvideo', src: clipUrl(c.id), poster: c.thumb ? thumbUrl(c.id) : null, autoplay: true, loop: true, playsinline: true, controls: true, preload: 'auto' });
  const go = (d) => clipSheet(list, idx + d, p);
  const meta = [`${c.duration.toLocaleString('cs')} s`, `${c.width}×${c.height}`, fmtBytes(c.size), c.source === '1se' ? 'z 1SE' : null].filter(Boolean).join(' · ');
  const age = ageText(p.birth_date, c.day);
  openSheet(h('div', { class: 'clip-sheet' },
    sheetHead(`${relDay(c.day)}${relDay(c.day).includes(fmtDate(c.day)) ? '' : ` · ${fmtDate(c.day, true)}`}`,
      h('button', { type: 'button', class: 'iconbtn small', 'aria-label': 'Možnosti', onclick: () => clipMenu(c, p) }, icon('more'))),
    h('div', { class: 'clipnav' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Předchozí vteřina', disabled: idx <= 0 ? true : null, onclick: () => go(-1) }, icon('back')),
      video,
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Další vteřina', disabled: idx >= list.length - 1 ? true : null, onclick: () => go(1) }, icon('fwd'))),
    c.note
      ? h('p', { class: 'clipnote' }, c.note)
      : h('button', { type: 'button', class: 'btn small addnote', onclick: () => editClip(c) }, icon('plus'), 'Přidat popisek'),
    h('p', { class: 'small muted' }, [age ? `${p.name}: ${age}` : null, meta].filter(Boolean).join(' · ')),
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => editClip(c) }, icon('edit'), 'Upravit'),
      h('button', { type: 'button', class: 'btn', onclick: () => { closeSheet(); addClips({ projectId: p.id, replace: c }); } }, icon('repeat'), 'Nahradit'),
      h('button', { type: 'button', class: 'btn danger', onclick: () => removeClip(c) }, icon('trash'), 'Smazat'))),
  { wide: true, label: 'Vteřina' });
}

function clipMenu(c, p) {
  actionSheet(fmtDayLong(c.day), [
    { label: 'Upravit popisek nebo den', icon: 'edit', run: () => editClip(c) },
    { label: 'Nahradit jiným videem', icon: 'repeat', run: () => addClips({ projectId: p.id, replace: c }) },
    { label: 'Přidat další vteřinu k tomuto dni', icon: 'plus', run: () => addClips({ projectId: p.id, day: c.day }) },
    state.projects.length > 1 ? { label: 'Přesunout k jinému projektu', icon: 'move', run: () => moveClip(c) } : null,
    { label: 'Stáhnout video', icon: 'download', run: () => downloadClip(c, p) },
    { label: 'Smazat', icon: 'trash', danger: true, run: () => removeClip(c) },
  ]);
}

function editClip(c) {
  formSheet({
    title: 'Upravit vteřinu',
    fields: [
      { name: 'note', label: 'Popisek', type: 'textarea', rows: 2, value: c.note || '', placeholder: 'Co se ten den dělo',
        hint: 'V sestřihu se ukáže pod datem, když je zapnuté „Popisky ve videu“.' },
      { name: 'day', label: 'Den', type: 'date', value: c.day },
    ],
    submit: async (v) => {
      await api(`/api/clips/${c.id}`, { method: 'PUT', body: { day: v.day, note: v.note } });
      toast('Uloženo');
      refreshView();
    },
  });
}

function moveClip(c) {
  formSheet({
    title: 'Přesunout k jinému projektu',
    fields: [{ name: 'project_id', label: 'Projekt', type: 'select', value: c.project_id, options: state.projects.map((p) => [p.id, p.name]) }],
    submitLabel: 'Přesunout',
    submit: async (v) => {
      await api(`/api/clips/${c.id}`, { method: 'PUT', body: { project_id: Number(v.project_id) } });
      toast('Přesunuto');
      refreshView();
    },
  });
}

function removeClip(c) {
  closeSheet();
  deleteWithUndo('Vteřina smazána',
    () => api(`/api/clips/${c.id}`, { method: 'DELETE' }),
    () => api(`/api/clips/${c.id}/restore`, { method: 'POST' }));
}

function downloadClip(c, p) {
  const a = h('a', { href: clipUrl(c.id), download: `${slug(p.name)}-${c.day}.mp4` });
  document.body.append(a);
  a.click();
  a.remove();
}

export const slug = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || '1se';

// ---------- přehrání měsíce (bez sestřihu: vteřiny jedna za druhou) ----------
export function playSheet(clips, p, title) {
  let i = 0;
  let stopped = false;
  const vids = [0, 1].map(() => h('video', { playsinline: true, preload: 'auto', class: 'pv' }));
  const label = h('div', { class: 'pv-label' });
  const counter = h('span', { class: 'small secondary num' });
  const stage = h('div', { class: 'pv-stage' }, ...vids, label);
  let front = 0;
  const load = (v, k) => { if (k < clips.length) { v.src = clipUrl(clips[k].id); v.load(); } };
  const show = () => {
    const v = vids[front];
    const c = clips[i];
    vids[front].classList.add('on');
    vids[1 - front].classList.remove('on');
    const age = ageText(p.birth_date, c.day);
    label.replaceChildren(h('b', null, fmtDate(c.day, true)), age ? h('span', null, age) : null);
    counter.textContent = `${i + 1} / ${clips.length}`;
    v.currentTime = 0;
    v.play().catch(() => {});
    load(vids[1 - front], i + 1);
  };
  for (const v of vids) {
    v.addEventListener('ended', () => {
      if (stopped || v !== vids[front]) return;
      if (i >= clips.length - 1) { counter.textContent = 'Konec'; return; }
      i++;
      front = 1 - front;
      show();
    });
  }
  const replay = h('button', { type: 'button', class: 'btn small', onclick: () => { i = 0; load(vids[front], 0); vids[front].addEventListener('loadeddata', show, { once: true }); } }, icon('repeat'), 'Znovu');
  openSheet(h('div', null, sheetHead(`${p.name} – ${title}`), stage, h('div', { class: 'actions' }, counter, replay,
    h('a', { class: 'btn small primary push-right', href: `#/sestrih/${p.id}` }, icon('film'), 'Udělat sestřih'))),
  { wide: true, label: 'Přehrát', onDismiss: () => { stopped = true; for (const v of vids) { v.pause(); v.removeAttribute('src'); v.load(); } } });
  load(vids[0], 0);
  vids[0].addEventListener('loadeddata', show, { once: true });
}

// ---------- nový / úprava projektu ----------
export function projectForm(p = null) {
  let color = p?.color || COLORS.find((c) => !state.projects.some((x) => x.color === c)) || COLORS[state.projects.length % COLORS.length];
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Barva' }, COLORS.map((c) => h('button', {
    type: 'button', class: 'swatch', role: 'radio', 'aria-checked': String(c === color), 'aria-label': c, style: { background: c },
    onclick: (e) => { color = c; for (const b of swatches.children) b.setAttribute('aria-checked', String(b === e.currentTarget)); },
  })));
  formSheet({
    title: p ? 'Nastavení projektu' : 'Nový projekt',
    fields: [
      { name: 'name', label: 'Název (jméno dítěte)', value: p?.name || '', placeholder: 'např. Anička' },
      { name: 'birth_date', label: 'Datum narození (nepovinné – věk do sestřihu)', type: 'date', value: p?.birth_date || '' },
    ],
    extra: h('div', null, h('div', { class: 'field' }, h('span', { class: 'label' }, 'Barva'), swatches),
      p ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn danger small', onclick: () => deleteProject(p) }, icon('trash'), 'Smazat projekt')) : null),
    submitLabel: p ? 'Uložit' : 'Založit',
    submit: async (v) => {
      const body = { name: v.name, birth_date: v.birth_date || null, color };
      if (p) await api(`/api/projects/${p.id}`, { method: 'PUT', body });
      else {
        const r = await api('/api/projects', { method: 'POST', body });
        await loadBootstrap();
        location.hash = `#/p/${r.project.id}`;
        return;
      }
      refreshView();
    },
  });
}

async function deleteProject(p) {
  closeSheet();
  const ok = await confirmSheet(`Smazat projekt ${p.name}?`, `Projekt i se všemi ${p.clips} ${plural(p.clips, 'vteřinou', 'vteřinami', 'vteřinami')} půjde do koše – 30 dní ho jde obnovit v Nastavení → Koš.`, { yes: 'Smazat', danger: true });
  if (!ok) return;
  try {
    await api(`/api/projects/${p.id}`, { method: 'DELETE' });
    await loadBootstrap();
    location.hash = '#/';
    toast('Projekt je v koši', { label: 'Vrátit', run: async () => { await api(`/api/projects/${p.id}/restore`, { method: 'POST' }); refreshView(); } });
  } catch (e) { errorToast(e); }
}
