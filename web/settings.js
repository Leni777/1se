// Nastavení: připomínka (Web Push), přidávání (jen videa), projekty a jejich pořadí, místo na serveru a v telefonu, koš, odhlášení.
import { api, errorToast, fmtBytes, fmtDate, h, icon, loadBootstrap, plural, state, toast } from './lib.js';
import { refreshView } from './ui.js';
import { disablePush, enablePush, pushState } from './push.js';
import { projectForm, thumbUrl } from './project.js';
import { byDaysToggle, onlyVideosToggle } from './add.js';

export async function viewSettings(_args, { quiet }) {
  if (!quiet) await loadBootstrap();
  const trash = await api('/api/trash');
  return [
    h('div', { class: 'pagehead' },
      h('a', { class: 'iconbtn small', href: '#/', 'aria-label': 'Zpět' }, icon('back')),
      h('div', { class: 'titles' }, h('h1', null, 'Nastavení'))),
    await reminderCard(),
    h('section', { class: 'card' }, h('h2', null, 'Přidávání vteřin'),
      h('p', { class: 'small secondary' }, 'Platí v tomto telefonu / prohlížeči. Když vybereš víc souborů najednou, appka je seřadí podle dne natočení.'),
      onlyVideosToggle(), byDaysToggle()),
    projectsCard(),
    storageCard(trash),
    h('section', { class: 'card' }, h('h2', null, 'Účet'),
      h('div', { class: 'actions' }, h('button', {
        type: 'button', class: 'btn',
        onclick: async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); location.reload(); },
      }, icon('logout'), 'Odhlásit'))),
  ];
}

async function reminderCard() {
  const r = state.reminder;
  const st = await pushState().catch(() => 'unsupported');
  const enabled = h('input', {
    type: 'checkbox', checked: r.enabled,
    onchange: async () => { try { state.reminder = (await api('/api/reminder', { method: 'PUT', body: { enabled: enabled.checked } })).reminder; toast('Uloženo'); } catch (e) { errorToast(e); } },
  });
  const hour = h('select', {
    'aria-label': 'Hodina připomínky',
    onchange: async () => { try { state.reminder = (await api('/api/reminder', { method: 'PUT', body: { hour: Number(hour.value) } })).reminder; toast('Uloženo'); } catch (e) { errorToast(e); } },
  }, Array.from({ length: 18 }, (_, i) => i + 6).map((x) => h('option', { value: x, selected: x === r.hour }, `${x}:00`)));
  const device = {
    on: ['Na tomto zařízení jsou upozornění zapnutá.', h('button', { type: 'button', class: 'btn small', onclick: () => run(disablePush, 'Upozornění vypnuta') }, 'Vypnout tady'),
      h('button', { type: 'button', class: 'btn small', onclick: () => run(async () => { const x = await api('/api/push/test', { method: 'POST' }); if (!x.results.some((y) => y.code >= 200 && y.code < 300)) throw new Error('Zkušební upozornění se nepodařilo poslat'); }, 'Zkušební upozornění odesláno') }, icon('bell'), 'Zkusit')],
    off: ['Na tomto zařízení upozornění zatím nejsou.', h('button', { type: 'button', class: 'btn small primary', onclick: () => run(enablePush, 'Upozornění zapnuta') }, icon('bell'), 'Zapnout tady')],
    denied: ['Upozornění jsou v prohlížeči zakázaná – povol je v nastavení stránky (zámek vedle adresy → Oznámení).'],
    unsupported: ['Tento prohlížeč upozornění neumí.'],
    'ios-install': ['Na iPhonu nejdřív přidej appku na plochu (Sdílet → Přidat na plochu) a otevři ji odtud.'],
  }[st];
  return h('section', { class: 'card' }, h('h2', null, 'Připomínka'),
    h('p', { class: 'small secondary' }, 'Když v nastavenou hodinu některému dítěti chybí dnešní vteřina, přijde upozornění do telefonu.'),
    h('label', { class: 'toggle' }, enabled, h('span', null, 'Připomínat')),
    h('label', { class: 'field inline' }, h('span', { class: 'label' }, 'V kolik'), hour),
    h('div', { class: 'actions' }, h('span', { class: 'small secondary' }, device[0]), ...device.slice(1)),
    state.push.devices ? h('p', { class: 'small muted' }, `Přihlášená zařízení: ${state.push.devices}`) : null);
}

async function run(fn, msg) {
  try { await fn(); toast(msg); refreshView(); } catch (e) { errorToast(e); }
}

function projectsCard() {
  const ps = state.projects;
  const move = async (i, d) => {
    const ids = ps.map((p) => p.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { await api('/api/projects/order', { method: 'POST', body: { ids } }); refreshView(); } catch (e) { errorToast(e); }
  };
  return h('section', { class: 'card' }, h('h2', null, 'Projekty'),
    ps.length ? h('ul', { class: 'plist' }, ps.map((p, i) => h('li', { style: { '--c': p.color } },
      h('span', { class: 'dot' }), h('span', { class: 'grow' }, p.name, h('span', { class: 'small muted' }, ` · ${p.clips} ${plural(p.clips, 'vteřina', 'vteřiny', 'vteřin')}`)),
      h('button', { type: 'button', class: 'iconbtn small', 'aria-label': 'Výš', disabled: i === 0 ? true : null, onclick: () => move(i, -1) }, icon('up')),
      h('button', { type: 'button', class: 'iconbtn small', 'aria-label': 'Níž', disabled: i === ps.length - 1 ? true : null, onclick: () => move(i, 1) }, icon('down')),
      h('button', { type: 'button', class: 'iconbtn small', 'aria-label': `Upravit ${p.name}`, onclick: () => projectForm(p) }, icon('edit'))))) : h('p', { class: 'empty' }, 'Zatím žádný projekt.'),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => projectForm() }, icon('plus'), 'Nový projekt')));
}

function storageCard(trash) {
  const s = trash.storage;
  const local = h('span', { class: 'small secondary' });
  (async () => {
    try {
      const c = await caches.open('1se-clips');
      const keys = await c.keys();
      local.textContent = keys.length ? `V tomto zařízení je uloženo ${keys.length} ${plural(keys.length, 'vteřina', 'vteřiny', 'vteřin')} (aby se sestřih nestahoval znovu).` : 'V tomto zařízení nejsou uložené žádné vteřiny.';
    } catch { local.textContent = ''; }
  })();
  const n = trash.clips.length + trash.projects.length;
  return h('section', { class: 'card' }, h('h2', null, 'Místo'),
    h('p', { class: 'small secondary' }, `Na serveru: ${s.clips - s.trash_clips} ${plural(s.clips - s.trash_clips, 'vteřina', 'vteřiny', 'vteřin')} · ${fmtBytes(s.bytes - s.trash_bytes)}`,
      s.trash_clips ? ` (+ v koši ${fmtBytes(s.trash_bytes)})` : ''),
    local,
    h('div', { class: 'actions' },
      h('a', { class: 'btn', href: '#/kos' }, icon('trash'), n ? `Koš (${n})` : 'Koš'),
      h('button', { type: 'button', class: 'btn', onclick: async () => { await caches.delete('1se-clips').catch(() => {}); toast('Uložené vteřiny smazány z tohoto zařízení'); refreshView(); } }, 'Uvolnit místo v zařízení')));
}

// ---------- koš ----------
export async function viewTrash() {
  const t = await api('/api/trash');
  const restoreClip = async (c) => { try { await api(`/api/clips/${c.id}/restore`, { method: 'POST' }); toast('Vteřina obnovena'); refreshView(); } catch (e) { errorToast(e); } };
  const purgeClip = async (c) => { try { await api(`/api/trash/clips/${c.id}`, { method: 'DELETE' }); toast('Smazáno natrvalo'); refreshView(); } catch (e) { errorToast(e); } };
  const restoreProject = async (p) => { try { await api(`/api/projects/${p.id}/restore`, { method: 'POST' }); await loadBootstrap(); toast('Projekt obnoven'); refreshView(); } catch (e) { errorToast(e); } };
  return [
    h('div', { class: 'pagehead' },
      h('a', { class: 'iconbtn small', href: '#/nastaveni', 'aria-label': 'Zpět' }, icon('back')),
      h('div', { class: 'titles' }, h('h1', null, 'Koš'), h('span', { class: 'secondary small' }, `Smazané se po ${t.days} dnech smaže natrvalo.`))),
    t.projects.length ? h('section', { class: 'card' }, h('h2', null, 'Projekty'),
      h('ul', { class: 'plist' }, t.projects.map((p) => h('li', { style: { '--c': p.color } }, h('span', { class: 'dot' }),
        h('span', { class: 'grow' }, p.name, h('span', { class: 'small muted' }, ` · ${p.clips} ${plural(p.clips, 'vteřina', 'vteřiny', 'vteřin')}`)),
        h('button', { type: 'button', class: 'btn small', onclick: () => restoreProject(p) }, 'Obnovit'))))) : null,
    h('section', { class: 'card' }, h('h2', null, 'Vteřiny'),
      t.clips.length ? h('ul', { class: 'trash' }, t.clips.map((c) => h('li', null,
        c.thumb ? h('img', { src: thumbUrl(c.id), alt: '', loading: 'lazy' }) : h('span', { class: 'nothumb' }, icon('video')),
        h('span', { class: 'grow' }, h('b', null, fmtDate(c.day, true)), h('span', { class: 'small muted block' }, c.project)),
        h('button', { type: 'button', class: 'btn small', onclick: () => restoreClip(c) }, 'Obnovit'),
        h('button', { type: 'button', class: 'iconbtn small', 'aria-label': 'Smazat natrvalo', onclick: () => purgeClip(c) }, icon('x'))))) : h('p', { class: 'empty' }, 'Koš je prázdný.')),
  ];
}
