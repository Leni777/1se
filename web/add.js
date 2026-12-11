// Přidání vteřiny: výběr videa (nebo fotky) z telefonu, posuvníkem vybrat, kterou vteřinu vzít, den a popisek.
// Výběr souborů v telefonu je systémový – appka mu nemůže přidat data ani ho filtrovat podle dne. Proto: volba „jen
// videa“ (accept), a když se vybere víc souborů, přehled seřazený podle dne natočení, soubory z dne, ke kterému se
// přidává, nahoře a vybrané (Lenka 11. 12. 2026: při přidávání ke staršímu dni nepoznala, co je z kterého dne).
// Den = kdy se vteřina přidává, ne kdy bylo video natočené (to se ukáže jen jako pomoc při výběru, neukládá se): dnes,
// a když už dnes vteřina je (natočila dvě, protože den předtím zapomněla), nabídne se poslední den, kterému vteřina
// chybí – každé video ke svému dni.
// Vteřina se vystřihne v prohlížeči (media.js) a na server jde jen ona (1–3 MB) s náhledem.
import { LS, addDays, api, apiUpload, apiUrl, clock, closeSheet, errorToast, fmtDate, fmtDayLong, h, icon, localToday, openSheet, plural, relDay, sheetHead, state, today, toast } from './lib.js';
import { refreshView } from './ui.js';

const LENGTHS = [1, 2, 3];
const LOOKBACK = 60;  // jak daleko dozadu hledat den bez vteřiny
const media = () => import('./media.js');

/** Ve výběru souborů jen videa (bez fotek) – nastavení v tomto prohlížeči. */
export const onlyVideos = () => !!LS.get('onlyVideos', false);
/** Výběr ze složky (Fotoaparát) a videa po dnech s datem přímo v appce, jako v 1SE – nastavení v tomto prohlížeči. */
export const byDays = () => !!LS.get('byDays', false) && 'webkitdirectory' in HTMLInputElement.prototype;
const toggle = (key, label, hint, cls) => {
  const cb = h('input', { type: 'checkbox', name: key, checked: !!LS.get(key, false), onchange: () => LS.set(key, cb.checked) });
  return h('label', { class: `toggle ${cls}`.trim() }, cb, h('span', null, label, hint ? h('span', { class: 'small muted block' }, hint) : null));
};
export function onlyVideosToggle(cls = '') { return toggle('onlyVideos', 'Vybírat jen videa (bez fotek)', null, cls); }
export function byDaysToggle(cls = '', hint = true) {
  if (!('webkitdirectory' in HTMLInputElement.prototype)) return null;
  return toggle('byDays', 'Vybírat ze složky po dnech (jako v 1SE)',
    hint ? 'Telefon se zeptá na složku s videi (Fotoaparát / Camera) a appka je ukáže po dnech s datem. Nic se nenahrává – jen vteřina, kterou uložíš.' : null, cls);
}

const VIDEO_EXT = /\.(mp4|mov|3gp|webm|mkv|m4v)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;
const isVideoFile = (f) => /^video\//.test(f.type) || VIDEO_EXT.test(f.name);
const isImageFile = (f) => /^image\//.test(f.type) || IMAGE_EXT.test(f.name);
/** Skryté soubory a složky (.thumbnails, .trashed-…) ve vybrané složce vynechat. */
const hiddenFile = (f) => (f.webkitRelativePath || f.name).split('/').some((x) => x.startsWith('.'));

/** Místní den (RRRR-MM-DD) z Date. */
const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const timeOf = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
/** „pátek 5. 12. v 15:30“ – kdy byl soubor natočený (jen pomoc při výběru, den vteřiny se podle toho neřídí). */
const takenText = (t) => `${relDay(dayOf(t.date)).replace(/^[A-ZÚ]/, (c) => c.toLowerCase())}${t.time ? ` v ${timeOf(t.date)}` : ''}`;

/** Které dny už mají vteřinu (posledních 60 dnů, po projektech); i vteřiny uložené právě teď v této dávce. */
function dayBook() {
  const cache = new Map();
  return {
    load(pid) {
      if (!cache.has(pid)) {
        cache.set(pid, api(`/api/clips?project=${pid}&from=${addDays(today(), -LOOKBACK)}&to=${today()}`)
          .then((r) => new Set(r.clips.map((c) => c.day))).catch(() => new Set()));
      }
      return cache.get(pid);
    },
    async add(pid, day) { (await this.load(pid)).add(day); },
  };
}

/** Výchozí den: dnes, a když už dnes vteřina je, poslední den bez vteřiny (nejvýš 60 dnů zpět). */
export function defaultDay(taken, td) {
  if (!taken.has(td)) return td;
  for (let i = 1; i <= LOOKBACK; i++) {
    const d = addDays(td, -i);
    if (!taken.has(d)) return d;
  }
  return td;
}

/** 3.2 → „0:03,2“ */
const tstr = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`;

/**
 * Otevře výběr souborů a pak editor pro každý vybraný soubor.
 *  projectId – předvybraný projekt (jinak naposledy použitý), day – předvybraný den (z kalendáře),
 *  replace – vteřina, kterou nové video nahradí.
 */
export function addClips({ projectId = null, day = null, replace = null } = {}) {
  if (!state.projects.length) { toast('Nejdřív založ projekt'); return; }
  const folder = byDays();
  const picker = document.getElementById(folder ? 'folderpicker' : 'picker');
  picker.value = '';
  if (!folder) {
    picker.multiple = !replace;
    picker.accept = onlyVideos() ? 'video/*' : 'video/*,image/*';
  }
  picker.onchange = async () => {
    let files = [...picker.files];
    picker.value = '';
    if (folder) files = files.filter((f) => !hiddenFile(f) && (isVideoFile(f) || (!onlyVideos() && isImageFile(f))));
    if (!files.length) { if (folder) toast('Ve vybrané složce nejsou žádná videa'); return; }
    const loading = folder ? 'Videa po dnech' : 'Vybrané soubory';
    if (files.length > 1 || folder) openSheet(h('div', null, sheetHead(loading), h('p', { class: 'muted' }, 'Načítám…')), { wide: true, label: loading });
    const M = await media();
    // ze složky jich můžou být tisíce → datum jen z názvu souboru / data souboru; jinak i z videa a EXIF
    const items = folder ? files.map((file) => ({ file, taken: M.quickTaken(file) }))
      : await Promise.all(files.map(async (file) => ({ file, taken: await M.takenAt(file).catch(() => null) })));
    const when = (it) => (it.taken ? +it.taken.date : it.file.lastModified || 0);
    items.sort((a, b) => when(a) - when(b));
    const chosen = items.length > 1 || folder
      ? await chooser(items, { fixedDay: replace?.day || day || null, gallery: folder, single: !!replace, again: () => addClips({ projectId, day, replace }) })
      : items;
    if (chosen?.length) runQueue(chosen, { projectId, day, replace, book: dayBook() });
  };
  picker.click();
}

/**
 * Přehled souborů po dnech natočení (náhled, čas, délka). Den, ke kterému se přidává (fixedDay), je nahoře a jeho
 * soubory vybrané. gallery = celá složka (tisíce souborů): nic dalšího předem vybraného, dny a náhledy se kreslí
 * postupně při posouvání. single = jen jeden soubor (nahrazení). Vrací vybrané položky, nebo null.
 */
function chooser(items, { fixedDay, gallery = false, single = false, again }) {
  return new Promise((resolve) => {
    let done = false;
    const observers = [];
    const finish = (r) => { if (!done) { done = true; observers.forEach((o) => o.disconnect()); resolve(r); } };
    const groups = new Map();
    for (const it of items) {
      const k = it.taken ? dayOf(it.taken.date) : '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    }
    for (const g of groups.values()) g.reverse();  // v rámci dne nejnovější první (jako v galerii)
    const keys = [...groups.keys()].sort((a, b) => (a === fixedDay ? -1 : b === fixedDay ? 1 : !a ? 1 : !b ? -1 : b.localeCompare(a)));
    const fromDay = fixedDay ? (groups.get(fixedDay) || []) : [];
    // vybrané předem: soubory z daného dne (z celé složky jen když je ten den jediný – jinak vybere sama), bez dne všechny
    const sel = new Set(fixedDay ? (gallery && fromDay.length > 1 ? [] : fromDay) : gallery ? [] : items);
    if (single && sel.size > 1) { const first = [...sel][0]; sel.clear(); sel.add(first); }

    const goBtn = h('button', { type: 'button', class: 'btn primary big', onclick: () => finish(items.filter((it) => sel.has(it))) });
    const update = () => {
      goBtn.disabled = !sel.size;
      goBtn.replaceChildren(icon('check'), sel.size ? (single ? 'Použít' : `Pokračovat (${sel.size})`) : gallery ? 'Klepnutím vyber video' : 'Vyber, co použít');
    };
    const tiles = new Map();  // položka → dlaždice
    // náhledy: jen pro dlaždice, které jsou vidět, jeden po druhém
    const queue = [];
    let pumping = false;
    const pump = async () => {
      if (pumping) return;
      pumping = true;
      const M = await media();
      while (queue.length && !done && root.isConnected) {
        const { it, b, kind } = queue.shift();
        try {
          const t = await M.thumbnail(it.file, 240);
          if (t.canvas) b.querySelector('.pick-thumb').replaceChildren(t.canvas);
          if (t.duration) kind.textContent = clock(t.duration);
        } catch { /* náhled nejde – zůstane ikona */ }
      }
      pumping = false;
    };
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        seen.unobserve(e.target);
        queue.push(e.target._pick);
      }
      pump();
    }, { rootMargin: '200px' });
    observers.push(seen);
    const tile = (it) => {
      const img = isImageFile(it.file);
      const kind = h('span', { class: 'pick-kind' }, img ? 'fotka' : '');
      const b = h('button', {
        type: 'button', class: 'pick-tile', 'aria-pressed': String(sel.has(it)),
        'aria-label': `${it.file.name || 'soubor'}${it.taken ? `, ${takenText(it.taken)}` : ''}`,
        onclick: () => {
          if (sel.has(it)) sel.delete(it);
          else {
            if (single) { for (const x of sel) tiles.get(x)?.setAttribute('aria-pressed', 'false'); sel.clear(); }
            sel.add(it);
          }
          b.setAttribute('aria-pressed', String(sel.has(it)));
          update();
        },
      }, h('span', { class: 'pick-thumb' }, icon(img ? 'eye' : 'video')), h('span', { class: 'pick-check' }, icon('check')),
      h('span', { class: 'pick-meta' }, h('span', null, it.taken?.time ? timeOf(it.taken.date) : ''), kind));
      b._pick = { it, b, kind };
      tiles.set(it, b);
      seen.observe(b);
      return b;
    };
    const daySection = (k) => h('section', { class: `pick-day${k && k === fixedDay ? ' target' : ''}`, 'data-day': k || null },
      h('h3', null, k ? relDay(k) : 'Bez data', k && k === fixedDay ? h('span', { class: 'badge' }, 'den vteřiny') : null),
      h('div', { class: 'pick-grid' }, groups.get(k).map(tile)));

    // dny se kreslí po dávkách (složka může mít tisíce souborů)
    const list = h('div', { class: 'pick-days' });
    const more = h('p', { class: 'small muted center pick-more' }, 'Načítám starší…');
    let next = 0;
    const renderMore = () => {
      let n = 0;
      while (next < keys.length && (n < 90 || !gallery)) { const k = keys[next++]; n += groups.get(k).length; list.append(daySection(k)); }
      more.hidden = next >= keys.length;
    };
    const moreObs = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting) && next < keys.length) renderMore(); }, { rootMargin: '400px' });
    observers.push(moreObs);

    const vid = gallery && onlyVideos();
    const picked = fromDay.length === 1 ? (vid ? 'video z toho dne je vybrané' : 'soubor z toho dne je vybraný')
      : (vid ? 'videa z toho dne jsou vybraná' : 'soubory z toho dne jsou vybrané');
    const hint = fixedDay
      ? (fromDay.length
        ? `Přidáváš ke dni ${fmtDayLong(fixedDay)} – ${picked} nahoře.`
        : `Ze dne ${fmtDayLong(fixedDay)} tu nic není. ${gallery ? 'Vyber video z jiného dne, nebo jinou složku.' : 'Vyber, který použít, nebo vyber jiné soubory.'}`)
      : gallery ? 'Seřazené po dnech, nejnovější nahoře. Klepnutím vybereš video (i víc najednou).' : 'Seřazené podle dne, kdy byly natočené. Klepnutím vybereš, které použít.';
    const root = h('div', { class: 'chooser' },
      sheetHead(gallery ? 'Videa po dnech' : `Vybráno ${items.length} ${plural(items.length, 'soubor', 'soubory', 'souborů')}`),
      h('p', { class: 'small secondary' }, hint),
      list, more,
      h('div', { class: 'actions sticky-bottom' }, goBtn,
        h('button', { type: 'button', class: 'btn', onclick: () => { finish(null); closeSheet(); again(); } }, gallery ? 'Jiná složka' : 'Vybrat jiné'),
        h('button', { type: 'button', class: 'btn', onclick: () => { finish(null); closeSheet(); } }, 'Zrušit')));
    renderMore();
    update();
    openSheet(root, { wide: true, label: gallery ? 'Videa po dnech' : 'Vybrané soubory', onDismiss: () => { finish(null); return true; } });
    moreObs.observe(more);
  });
}

/** Editor pro soubory jeden po druhém (víc vybraných videí najednou). items = [{ file, taken }] */
export async function runQueue(items, opts) {
  const saved = [];
  for (let i = 0; i < items.length; i++) {
    const r = await editor(items[i].file, { ...opts, taken: items[i].taken, index: i, total: items.length });
    if (r === 'cancel') break;
    if (r && typeof r === 'object') {
      saved.push(r);
      await opts.book?.add(r.project_id, r.day);
    }
  }
  closeSheet();
  if (!saved.length) return;
  const last = saved[saved.length - 1];
  toast(saved.length > 1 ? `Uloženo ${saved.length} ${plural(saved.length, 'vteřina', 'vteřiny', 'vteřin')}`
    : `Vteřina uložena${last.day === today() ? '' : ` ke dni ${fmtDate(last.day, true)}`}`);
  // kalendář jiného měsíce nebo projektu → přejít tam, ať je nová vteřina vidět
  const m = location.hash.match(/^#\/p\/(\d+)(?:\/(\d{4}-\d{2}))?/);
  if (m) {
    const shown = m[2] || today().slice(0, 7);
    if (Number(m[1]) !== last.project_id || shown !== last.day.slice(0, 7)) { location.hash = `#/p/${last.project_id}/${last.day.slice(0, 7)}`; return; }
  }
  refreshView();
}

/** Editor jednoho souboru. Vrací uloženou vteřinu, nebo 'skip' | 'cancel'. */
function editor(file, { projectId, day, replace, taken = null, index, total, book = dayBook() }) {
  return new Promise((resolve) => {
    let done = false;
    let busy = null;  // AbortController během stříhání a nahrávání
    let url = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      if (url) URL.revokeObjectURL(url);
      document.body.classList.remove('busy');
      resolve(r);
    };
    const title = replace ? 'Nahradit vteřinu' : total > 1 ? `Nová vteřina (${index + 1} z ${total})` : 'Nová vteřina';
    const body = h('div', { class: 'editor' }, h('p', { class: 'muted' }, 'Načítám video…'));
    const root = h('div', null, sheetHead(title), body);
    openSheet(root, {
      wide: true, label: title,
      onDismiss: () => {
        if (busy) { busy.abort(); return false; }  // první klepnutí vedle zruší zpracování, panel zůstane
        finish('cancel');
        return true;
      },
    });

    (async () => {
      let M;
      try {
        M = await media();
        if (!M.supported()) throw new Error('Tento prohlížeč neumí stříhat video. Použij aktuální Chrome (na Androidu i na počítači).');
      } catch (e) {
        showError(e);
        return;
      }
      let info;
      try {
        info = await M.probe(file);
      } catch (e) {
        showError(e);
        return;
      }
      build(M, info);
    })();

    function showError(e) {
      body.replaceChildren(
        h('p', { class: 'bad', role: 'alert' }, `${file.name || 'Soubor'}: ${e.message || e}`),
        h('div', { class: 'actions' },
          total > 1 && index < total - 1 ? h('button', { class: 'btn primary', type: 'button', onclick: () => finish('skip') }, 'Další soubor') : null,
          h('button', { class: 'btn', type: 'button', onclick: () => finish('cancel') }, 'Zavřít')));
    }

    function build(M, info) {
      const isImg = info.kind === 'image';
      const dur = info.duration;
      let length = isImg ? 1 : Math.min(dur, 1);
      if (!isImg && dur > 0 && length <= 0) length = dur;
      let start = isImg ? 0 : Math.max(0, (dur - length) / 2);

      // projekt
      let pid = replace ? replace.project_id : Number(projectId || LS.get('project')) || state.projects[0].id;
      if (!state.projects.some((p) => p.id === pid)) pid = state.projects[0].id;
      const projChips = !replace && state.projects.length > 1 ? h('div', { class: 'chips wrap', role: 'group', 'aria-label': 'Projekt' },
        state.projects.map((p) => h('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(p.id === pid), style: { '--c': p.color },
          onclick: (e) => { pid = p.id; for (const b of projChips.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); suggestDay(); },
        }, h('span', { class: 'dot' }), p.name))) : null;

      // náhled
      url = URL.createObjectURL(file);
      const preview = isImg
        ? h('img', { class: 'preview', src: url, alt: '' })
        : h('video', { class: 'preview', src: url, muted: true, playsinline: true, autoplay: true, preload: 'auto' });
      if (!isImg) preview.muted = true;
      const soundBtn = isImg ? null : h('button', {
        type: 'button', class: 'iconbtn small overlay-btn', 'aria-label': 'Zvuk',
        onclick: () => { preview.muted = !preview.muted; soundBtn.replaceChildren(icon(preview.muted ? 'mute' : 'sound')); },
      }, icon('mute'));
      // smyčka vybrané vteřiny
      if (!isImg) {
        const s0 = () => info.start + start;
        const check = () => {
          if (done) return;
          if (preview.currentTime < s0() - 0.05 || preview.currentTime >= s0() + length) preview.currentTime = s0();
        };
        if (preview.requestVideoFrameCallback) {
          const tick = () => { check(); if (!done) preview.requestVideoFrameCallback(tick); };
          preview.requestVideoFrameCallback(tick);
        }
        preview.addEventListener('timeupdate', check);
        preview.addEventListener('ended', () => { preview.currentTime = s0(); preview.play().catch(() => {}); });
        preview.addEventListener('loadedmetadata', () => { preview.currentTime = s0(); preview.play().catch(() => {}); }, { once: true });
      }

      // časová osa
      const win = h('div', { class: 'strip-window' });
      const strip = h('div', { class: 'strip' }, win);
      const range = h('input', { type: 'range', class: 'strip-range', min: 0, max: Math.max(0, dur - length), step: 0.01, value: start, 'aria-label': 'Začátek vteřiny' });
      const timeLabel = h('div', { class: 'small secondary num timeline-label' });
      const placeWindow = () => {
        if (dur <= 0) return;
        win.style.left = `${(start / dur) * 100}%`;
        win.style.width = `${Math.max(1.5, (length / dur) * 100)}%`;
        timeLabel.textContent = `${tstr(start)} – ${tstr(start + length)}  (video má ${tstr(dur)})`;
      };
      const setStart = (v, seek = true) => {
        start = Math.min(Math.max(0, v), Math.max(0, dur - length));
        range.value = start;
        placeWindow();
        if (seek && !isImg) { preview.currentTime = info.start + start; preview.play().catch(() => {}); }
      };
      range.addEventListener('input', () => setStart(Number(range.value)));
      // klepnutí / tažení přímo na pásu
      const fromPointer = (e) => {
        const r = strip.getBoundingClientRect();
        setStart(((e.clientX - r.left) / r.width) * dur - length / 2);
      };
      strip.addEventListener('pointerdown', (e) => { strip.setPointerCapture(e.pointerId); fromPointer(e); });
      strip.addEventListener('pointermove', (e) => { if (strip.hasPointerCapture(e.pointerId)) fromPointer(e); });
      if (!isImg) {
        M.filmstrip(file, { count: matchMedia('(min-width: 700px)').matches ? 12 : 7, height: 64, duration: dur, start: info.start })
          .then((cs) => { for (const c of cs) if (c) { c.classList?.add('frame'); strip.insertBefore(c instanceof HTMLCanvasElement ? c : toCanvas(c), win); } })
          .catch(() => {});
      }
      const nudge = (d) => h('button', { type: 'button', class: 'btn small', onclick: () => setStart(start + d) }, d < 0 ? '‹ 0,1 s' : '0,1 s ›');

      // délka
      const lenSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Délka' }, LENGTHS.map((l) => h('button', {
        type: 'button', 'aria-pressed': String(Math.abs(l - length) < 0.01), disabled: !isImg && dur + 0.05 < l ? true : null,
        onclick: (e) => {
          length = l;
          for (const b of lenSeg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
          range.max = Math.max(0, dur - length);
          setStart(start);
        },
      }, `${l} s`)));

      // den: z kalendáře / nahrazované vteřiny, jinak dnes nebo poslední den bez vteřiny
      const fixedDay = replace?.day || day || null;
      let dayTouched = false;
      const dayInput = h('input', { type: 'date', name: 'day', 'aria-label': 'Den', value: fixedDay || today(), max: localToday() > today() ? localToday() : today(), required: true });
      const dayHint = h('span', { class: 'hint small muted' });
      const dayChips = h('div', { class: 'chips wrap daychips', role: 'group', 'aria-label': 'Rychlý výběr dne' });
      const pname = () => state.projects.find((p) => p.id === pid)?.name || '';
      // kdy byl soubor natočený – jen pro kontrolu, že je to ten správný; jiný den než den vteřiny se zvýrazní
      const takenLine = taken ? h('p', { class: 'small taken' }) : null;
      const showTaken = () => {
        if (!takenLine) return;
        const other = dayInput.value && dayOf(taken.date) !== dayInput.value;
        takenLine.classList.toggle('warn', !!other);
        takenLine.textContent = `${isImg ? 'Fotka je' : 'Video je natočené'} ${takenText(taken)}`
          + (other ? ` – jiný den než ${relDay(dayInput.value).replace(/^[A-ZÚ]/, (c) => c.toLowerCase())}` : '');
      };
      const setDay = (d, touched) => {
        dayInput.value = d;
        if (touched) dayTouched = true;
        for (const b of dayChips.children) b.setAttribute('aria-pressed', String(b.dataset.day === d));
        showTaken();
      };
      async function suggestDay() {
        if (fixedDay) return;
        const forPid = pid;
        const taken = await book.load(forPid);
        if (forPid !== pid || done) return;
        const td = today();
        const def = defaultDay(taken, td);
        if (!dayTouched) { dayInput.value = def; showTaken(); }
        // rychlá volba: dnes + poslední dny bez vteřiny
        const free = [];
        for (let i = 1; i <= LOOKBACK && free.length < 3; i++) if (!taken.has(addDays(td, -i))) free.push(addDays(td, -i));
        dayChips.replaceChildren(...[td, ...free].map((d) => h('button', {
          type: 'button', class: 'chip', 'data-day': d, 'aria-pressed': String(d === dayInput.value),
          onclick: () => setDay(d, true),
        }, relDay(d), d === td && taken.has(td) ? h('span', { class: 'small muted' }, '· už má') : null)));
        dayHint.textContent = def !== td && !dayTouched ? `Dnes už ${pname()} vteřinu má – dávám ji k poslednímu dni, kterému chybí.` : '';
      }
      const note = h('input', { type: 'text', name: 'note', maxlength: 500, placeholder: 'Co se ten den dělo (nepovinné, ukáže se v sestřihu)', value: replace?.note || '' });

      const err = h('p', { class: 'small bad', role: 'alert' });
      const bar = h('div', { class: 'bar' }, h('span'));
      const status = h('div', { class: 'progress', hidden: true }, h('span', { class: 'small secondary' }), bar);
      const setStatus = (text, frac) => {
        status.hidden = false;
        status.firstChild.textContent = text;
        bar.firstChild.style.width = `${Math.round(frac * 100)}%`;
      };
      const saveBtn = h('button', { type: 'submit', class: 'btn primary big' }, icon('check'), replace ? 'Nahradit' : 'Uložit vteřinu');
      const skipBtn = total > 1 && index < total - 1 ? h('button', { type: 'button', class: 'btn', onclick: () => finish('skip') }, 'Přeskočit') : null;
      const cancelBtn = h('button', { type: 'button', class: 'btn', onclick: () => { if (busy) busy.abort(); else finish('cancel'); } }, 'Zrušit');

      const form = h('form', {
        onsubmit: async (e) => {
          e.preventDefault();
          if (busy) return;
          err.textContent = '';
          if (!dayInput.value) { err.textContent = 'Vyber den'; return; }
          busy = new AbortController();
          document.body.classList.add('busy');
          form.classList.add('working');
          saveBtn.disabled = true;
          if (skipBtn) skipBtn.disabled = true;
          try {
            if (!isImg) preview.pause();
            setStatus('Stříhám vteřinu…', 0);
            const clip = await M.makeClip(file, { start, length, signal: busy.signal, onProgress: (p) => setStatus(`Stříhám vteřinu… ${Math.round(p * 100)} %`, p * 0.5) });
            const fd = new FormData();
            fd.append('project_id', String(pid));
            fd.append('day', dayInput.value);
            fd.append('duration', String(clip.duration));
            fd.append('width', String(clip.width));
            fd.append('height', String(clip.height));
            fd.append('note', note.value.trim());
            if (replace) fd.append('replace', String(replace.id));
            fd.append('video', clip.blob, 'vterina.mp4');
            if (clip.thumb) fd.append('thumb', clip.thumb, 'nahled.jpg');
            setStatus('Nahrávám…', 0.5);
            const r = await apiUpload('/api/clips', fd, { signal: busy.signal, onProgress: (p) => setStatus(`Nahrávám… ${Math.round(p * 100)} %`, 0.5 + p * 0.5) });
            M.cacheClip(new URL(apiUrl(`/api/clips/${r.clip.id}/video`), location.href).href, clip.blob);
            LS.set('project', pid);
            busy = null;
            finish(r.clip);
          } catch (x) {
            const aborted = x?.name === 'AbortError' || busy?.signal.aborted;
            busy = null;
            document.body.classList.remove('busy');
            form.classList.remove('working');
            saveBtn.disabled = false;
            if (skipBtn) skipBtn.disabled = false;
            status.hidden = true;
            if (!isImg) preview.play().catch(() => {});
            err.textContent = aborted ? 'Zrušeno' : (x.message || 'Nepodařilo se uložit');
            if (!aborted) errorToast(x);
          }
        },
      },
      projChips,
      h('div', { class: 'preview-wrap' }, preview, soundBtn),
      takenLine,
      isImg ? h('p', { class: 'small secondary' }, 'Fotka – v sestřihu bude jako vteřina bez zvuku.') : [
        h('div', { class: 'timeline' }, strip, range),
        h('div', { class: 'timeline-row' }, nudge(-0.1), timeLabel, nudge(0.1)),
      ],
      h('div', { class: 'field inline' }, h('span', { class: 'label' }, 'Délka'), lenSeg),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Den'), fixedDay ? null : dayChips, dayInput, dayHint),
      h('label', { class: 'field' }, h('span', { class: 'label' }, 'Popisek'), note),
      status, err,
      h('div', { class: 'actions sticky-bottom' }, saveBtn, skipBtn, cancelBtn));
      body.replaceChildren(form);
      dayInput.addEventListener('change', () => { setDay(dayInput.value, true); dayHint.textContent = ''; });
      showTaken();
      suggestDay();
      placeWindow();
    }
  });
}

/** OffscreenCanvas / ImageBitmap → obyčejný canvas pro zobrazení. */
function toCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').drawImage(src, 0, 0);
  c.className = 'frame';
  return c;
}
