// Sestřih: vybrat období (měsíc, rok, vlastní), formát a co má být ve videu (datum, věk, zvuk). Video se složí
// přímo v telefonu / počítači (media.js) a pak jde sdílet (WhatsApp…) nebo stáhnout. Na server se neukládá.
import { LS, addDays, api, clock, errorToast, fmtBytes, fmtDate, h, icon, loadBootstrap, plural, projectById, state, toast } from './lib.js';
import { ORIENT, addMonth, ageText, clipUrl, monthName, slug } from './project.js';

const SIZES = {
  landscape: { 1080: [1920, 1080], 720: [1280, 720] },
  portrait: { 1080: [1080, 1920], 720: [720, 1280] },
  square: { 1080: [1080, 1080], 720: [720, 720] },
};

/**
 * Roky od jedněch narozenin do druhých (oba dny včetně, např. 11. 12. 2025 – 11. 12. 2026), nejnovější první;
 * jen ty, ve kterých můžou být vteřiny (od první vteřiny projektu), nejvýš 4.
 */
export function birthdayYears(birth, td, firstDay) {
  if (!birth) return [];
  const [by, bm, bd] = birth.split('-').map(Number);
  const bday = (y) => new Date(Date.UTC(y, bm - 1, bd)).toISOString().slice(0, 10);
  let y = Number(td.slice(0, 4));
  if (bday(y) > td) y--;
  const out = [];
  for (; y >= by; y--) {  // všechny roky od narození (Martínek má z 1SE vteřiny od narození, 5 let)
    const from = bday(y), to = bday(y + 1);
    if (firstDay && to < firstDay) break;
    out.push([`bday${y}`, y === by ? 'Narození → 1. narozeniny' : `Narozeniny ${y} → ${y + 1}`, () => [from, to]]);
  }
  return out;
}

/** Předvolby období: [klíč, popis, () => [od, do]] */
function presets(td, p) {
  const m = td.slice(0, 7);
  const y = Number(td.slice(0, 4));
  const pm = addMonth(m, -1);
  return [
    ['month', 'Tento měsíc', () => [`${m}-01`, td]],
    ['prev', `${monthName(pm).split(' ')[0]}`, () => [`${pm}-01`, addDays(`${m}-01`, -1)]],
    ['year', `Rok ${y}`, () => [`${y}-01-01`, td]],
    ['lastyear', `Rok ${y - 1}`, () => [`${y - 1}-01-01`, `${y - 1}-12-31`]],
    ...birthdayYears(p.birth_date, td, p.first_day),
    ['all', 'Celé', () => ['2000-01-01', td]],
  ];
}

let job = null;  // probíhající sestřih (přežije překreslení stránky)

/**
 * Text vteřiny v sestřihu: den z kalendáře (ke kterému je vteřina přidaná, ne kdy bylo video natočené), jméno a věk,
 * popisek vteřiny – každé jde vypnout. Popisek je { caption } (zalomí se až při kreslení, podle šířky videa).
 */
export function clipLabel(c, p, opt) {
  const second = [opt.name ? p.name : null, opt.age && p.birth_date ? ageText(p.birth_date, c.day) : null].filter(Boolean).join(' · ');
  const out = [opt.date ? fmtDate(c.day, true) : null, second || null].filter(Boolean);
  if (opt.note && c.note && c.note.trim()) out.push({ caption: c.note.trim() });
  return out;
}

export async function viewCompile([id], { setCleanup, quiet }) {
  if (!quiet || !projectById(id)) await loadBootstrap();
  const p = projectById(id);
  if (!p) return h('div', { class: 'banner' }, 'Projekt neexistuje. ', h('a', { href: '#/' }, 'Zpět na přehled'));
  if (job && job.projectId === p.id && job.root) return job.root;  // návrat ke rozdělané práci

  const td = state.today;
  const saved = LS.get(`compile:${p.id}`, {});
  const opt = {
    preset: saved.preset || 'month',
    from: saved.from || `${td.slice(0, 7)}-01`,
    to: saved.to || td,
    orientation: saved.orientation || 'auto',
    quality: saved.quality || 1080,
    date: saved.date ?? true,
    age: saved.age ?? !!p.birth_date,
    name: saved.name ?? false,
    note: saved.note ?? true,
    audio: saved.audio ?? true,
    onePerDay: saved.onePerDay ?? false,
  };
  const save = () => LS.set(`compile:${p.id}`, opt);
  const P = presets(td, p);
  if (opt.preset !== 'custom') {
    const pr = P.find((x) => x[0] === opt.preset) || P[0];
    [opt.from, opt.to] = pr[2]();
  }

  // ---- období ----
  const fromI = h('input', { type: 'date', value: opt.from === '2000-01-01' ? (p.first_day || td) : opt.from, max: td, 'aria-label': 'Od' });
  const toI = h('input', { type: 'date', value: opt.to, max: td, 'aria-label': 'Do' });
  const chips = h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Období' },
    [...P, ['custom', 'Vlastní']].map(([key, label]) => h('button', {
      type: 'button', class: 'chip', 'data-preset': key, 'aria-pressed': String(opt.preset === key),
      onclick: () => {
        opt.preset = key;
        if (key !== 'custom') {
          [opt.from, opt.to] = P.find((x) => x[0] === key)[2]();
          fromI.value = opt.from === '2000-01-01' ? (p.first_day || td) : opt.from;
          toI.value = opt.to;
        }
        for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.preset === key));
        save();
        loadClips();
      },
    }, label)));
  const onDates = () => {
    opt.preset = 'custom';
    opt.from = fromI.value || td;
    opt.to = toI.value || td;
    for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.preset === 'custom'));
    save();
    loadClips();
  };
  fromI.addEventListener('change', onDates);
  toI.addEventListener('change', onDates);
  const summary = h('p', { class: 'summary' }, 'Načítám…');

  // ---- nastavení ----
  const seg = (key, options, label) => {
    const el = h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([v, l]) => h('button', {
      type: 'button', 'aria-pressed': String(opt[key] === v), 'data-v': v,
      onclick: (e) => { opt[key] = v; save(); for (const b of el.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); updateSummary(); },
    }, l)));
    return el;
  };
  const toggle = (key, label, hint = null) => {
    const cb = h('input', { type: 'checkbox', checked: !!opt[key], onchange: () => { opt[key] = cb.checked; save(); updateSummary(); } });
    return h('label', { class: 'toggle' }, cb, h('span', null, label, hint ? h('span', { class: 'small muted block' }, hint) : null));
  };

  let clips = [];
  let loadSeq = 0;
  async function loadClips() {
    const seq = ++loadSeq;
    summary.textContent = 'Načítám…';
    try {
      const from = opt.from <= opt.to ? opt.from : opt.to;
      const to = opt.from <= opt.to ? opt.to : opt.from;
      const r = await api(`/api/clips?project=${p.id}&from=${from}&to=${to}`);
      if (seq !== loadSeq) return;
      clips = r.clips;
      updateSummary();
    } catch (e) {
      if (seq === loadSeq) summary.textContent = e.message;
    }
  }
  const selected = () => {
    if (!opt.onePerDay) return clips;
    const seen = new Set();
    return clips.filter((c) => (seen.has(c.day) ? false : (seen.add(c.day), true)));
  };
  function updateSummary() {
    const list = selected();
    const days = new Set(list.map((c) => c.day)).size;
    const secs = list.reduce((a, c) => a + Math.max(1 / 30, Math.round(c.duration * 30) / 30), 0);
    goBtn.disabled = !list.length;
    if (!list.length) { summary.replaceChildren('V tomto období nejsou žádné vteřiny.'); autoNote.textContent = ''; return; }
    const first = list[0].day, last = list[list.length - 1].day;
    summary.replaceChildren(h('b', null, `${list.length} ${plural(list.length, 'vteřina', 'vteřiny', 'vteřin')}`),
      ` z ${days} ${plural(days, 'dne', 'dnů', 'dnů')} (${fmtDate(first, true)} – ${fmtDate(last, true)}) · sestřih bude mít `, h('b', null, clock(secs)));
    autoNote.textContent = opt.orientation === 'auto' ? `Podle vteřin: ${ORIENT[autoOrientation(list)].toLowerCase()}` : '';
    const multi = clips.length !== new Set(clips.map((c) => c.day)).size;
    onePerDayRow.hidden = !multi;
  }

  const autoNote = h('span', { class: 'hint small muted' });
  /** Formát podle vteřin: jak je natočená většina (na šířku / na výšku / čtverec). */
  const autoOrientation = (list) => {
    const n = { landscape: 0, portrait: 0, square: 0 };
    for (const c of list) n[c.width > c.height * 1.1 ? 'landscape' : c.height > c.width * 1.1 ? 'portrait' : 'square']++;
    return n.portrait > n.landscape && n.portrait >= n.square ? 'portrait' : n.square > n.landscape && n.square > n.portrait ? 'square' : 'landscape';
  };
  const orientation = (list) => (opt.orientation === 'auto' ? autoOrientation(list) : opt.orientation);
  const goBtn = h('button', { type: 'button', class: 'btn primary big', disabled: true, onclick: () => run() }, icon('film'), 'Vytvořit sestřih');
  const onePerDayRow = toggle('onePerDay', 'Jen jedna vteřina na den', 'Když je v jeden den víc vteřin, vezme se jen první.');
  const form = h('div', null,
    h('section', { class: 'card' }, h('h2', null, 'Období'), chips,
      h('div', { class: 'row2' }, h('label', { class: 'field' }, h('span', { class: 'label' }, 'Od'), fromI), h('label', { class: 'field' }, h('span', { class: 'label' }, 'Do'), toI)),
      summary),
    h('section', { class: 'card' }, h('h2', null, 'Jak má vypadat'),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Formát'), seg('orientation', [['auto', 'Automaticky'], ...Object.entries(ORIENT).map(([k, v]) => [k, v.split(' (')[0]])], 'Formát'), autoNote),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Kvalita'), seg('quality', [[1080, 'Full HD'], [720, 'Menší (720p)']], 'Kvalita')),
      toggle('date', 'Datum ve videu'),
      p.birth_date ? toggle('age', 'Věk ve videu', `např. „${ageText(p.birth_date, td) || '1 rok'}“`) : null,
      toggle('name', `Jméno ve videu (${p.name})`),
      toggle('note', 'Popisky ve videu', 'Text, který je napsaný u vteřiny.'),
      toggle('audio', 'Se zvukem'),
      onePerDayRow),
    h('div', { class: 'actions center' }, goBtn),
    h('p', { class: 'small muted center' }, 'Video se skládá přímo v telefonu – nech appku otevřenou, dokud nebude hotové. Rok vteřin trvá pár minut.'));

  const area = h('div', null, form);
  const root = h('div', null,
    h('div', { class: 'pagehead' },
      h('a', { class: 'iconbtn small', href: `#/p/${p.id}`, 'aria-label': 'Zpět' }, icon('back')),
      h('div', { class: 'titles' }, h('h1', null, 'Sestřih'), h('span', { class: 'secondary small ptitle', style: { '--c': p.color } }, h('span', { class: 'dot' }), p.name))),
    area);
  loadClips();
  setCleanup(() => { if (job && !job.running) job = null; });

  // ---- vytvoření ----
  async function run() {
    const list = selected();
    if (!list.length) return;
    const [width, height] = SIZES[orientation(list)][opt.quality];
    const input = list.map((c) => ({
      url: new URL(clipUrl(c.id), location.href).href,
      duration: c.duration,
      label: clipLabel(c, p, opt),
    }));
    const ac = new AbortController();
    const bar = h('div', { class: 'bar' }, h('span'));
    const text = h('p', { class: 'num' }, 'Připravuji…');
    const started = Date.now();
    area.replaceChildren(h('section', { class: 'card progress-card' }, h('h2', null, 'Skládám sestřih…'), bar, text,
      h('p', { class: 'small muted' }, 'Nech appku otevřenou a obrazovku zapnutou.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => ac.abort() }, 'Zrušit'))));
    job = { projectId: p.id, root, running: true };
    document.body.classList.add('busy');
    let lock = null;
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* nevadí */ }
    try {
      const M = await import('./media.js');
      if (!M.supported()) throw new Error('Tento prohlížeč neumí skládat video. Použij aktuální Chrome.');
      const blob = await M.compile(input, {
        width, height, audio: opt.audio, signal: ac.signal,
        onProgress: ({ done, total, clip, clips: n }) => {
          const f = done / total;
          bar.firstChild.style.width = `${(f * 100).toFixed(1)}%`;
          const el = (Date.now() - started) / 1000;
          const left = f > 0.03 ? Math.max(0, (el / f) * (1 - f)) : null;
          text.textContent = `Vteřina ${clip} z ${n}${left != null ? ` · zbývá asi ${clock(left)}` : ''}`;
        },
      });
      const from = list[0].day, to = list[list.length - 1].day;
      const name = `${slug(p.name)}-${from === to ? from : `${from}_${to}`}.mp4`;
      const file = new File([blob], name, { type: 'video/mp4' });
      showResult(file, list, (Date.now() - started) / 1000);
    } catch (e) {
      const aborted = e?.name === 'AbortError' || ac.signal.aborted;
      area.replaceChildren(form);
      if (aborted) toast('Sestřih zrušen');
      else { errorToast(e); summary.replaceChildren(h('span', { class: 'bad' }, `Sestřih se nepovedl: ${e.message || e}`)); }
      job = null;
    } finally {
      document.body.classList.remove('busy');
      try { await lock?.release(); } catch { /* nic */ }
      if (job) job.running = false;
    }
  }

  function showResult(file, list, secs) {
    const url = URL.createObjectURL(file);
    const canShare = !!navigator.canShare?.({ files: [file] });
    const share = async () => {
      try { await navigator.share({ files: [file], title: file.name }); } catch (e) { if (e.name !== 'AbortError') errorToast(e); }
    };
    area.replaceChildren(h('section', { class: 'card result' },
      h('h2', null, 'Hotovo'),
      h('video', { class: 'result-video', src: url, controls: true, playsinline: true, autoplay: true }),
      h('p', { class: 'small secondary' }, `${list.length} ${plural(list.length, 'vteřina', 'vteřiny', 'vteřin')} · ${fmtBytes(file.size)} · složeno za ${clock(secs)}`),
      h('div', { class: 'actions' },
        canShare ? h('button', { type: 'button', class: 'btn primary', onclick: share }, icon('share'), 'Sdílet') : null,
        h('a', { class: `btn${canShare ? '' : ' primary'}`, href: url, download: file.name }, icon('download'), 'Stáhnout'),
        h('button', { type: 'button', class: 'btn', onclick: () => { URL.revokeObjectURL(url); job = null; area.replaceChildren(form); } }, 'Udělat jiný'))));
  }

  return root;
}

