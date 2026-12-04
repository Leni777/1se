// Přehled: projekty (jedno dítě = jeden projekt), u každého poslední vteřina, kolik jich je, řada dní a jestli je dnešní.
import { fmtDate, fmtDayLong, h, icon, loadBootstrap, plural, state } from './lib.js';
import { addClips } from './add.js';
import { projectForm, thumbUrl } from './project.js';

export async function viewHome(_args, { quiet }) {
  if (!quiet) await loadBootstrap();
  const head = h('div', { class: 'pagehead' },
    h('img', { class: 'logo', src: 'icon.svg', alt: '', width: 36, height: 36 }),
    h('div', { class: 'titles' }, h('h1', null, '1se'), h('span', { class: 'secondary' }, `Dnes je ${fmtDayLong(state.today)}`)),
    h('a', { class: 'iconbtn', href: '#/nastaveni', 'aria-label': 'Nastavení' }, icon('gear')));
  if (!state.projects.length) {
    return [head, h('section', { class: 'card intro' },
      h('h2', null, 'Vteřina každý den'),
      h('p', null, 'Založ projekt pro každé dítě. Pak každý den přidáš vteřinu videa z telefonu a kdykoli z nich necháš udělat sestřih – za měsíc, za rok nebo za celou dobu.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: () => projectForm() }, icon('plus'), 'Založit projekt')))];
  }
  return [head,
    h('div', { class: 'projects' }, state.projects.map(projectCard)),
    h('div', { class: 'actions center' }, h('button', { type: 'button', class: 'btn', onclick: () => projectForm() }, icon('plus'), 'Nový projekt'))];
}

function projectCard(p) {
  const todayDone = p.today > 0;
  return h('section', { class: 'card pcard', style: { '--c': p.color }, 'data-project': p.id },
    h('a', { class: 'pthumb', href: `#/p/${p.id}`, 'aria-label': `Otevřít ${p.name}` },
      p.last_thumb ? h('img', { src: thumbUrl(p.last_thumb), alt: '', decoding: 'async' }) : h('span', { class: 'nothumb' }, icon('video')),
      todayDone ? h('span', { class: 'badge good today-badge' }, icon('check', 'ic sm'), 'Dnes') : null),
    h('div', { class: 'pbody' },
      h('a', { class: 'pname', href: `#/p/${p.id}` }, h('span', { class: 'dot' }), h('h2', null, p.name)),
      h('div', { class: 'small secondary' },
        p.clips ? `${p.clips} ${plural(p.clips, 'vteřina', 'vteřiny', 'vteřin')} · od ${fmtDate(p.first_day, true)}` : 'Zatím žádná vteřina'),
      p.streak > 1 ? h('div', { class: 'small streak' }, icon('flame', 'ic sm'), `${p.streak} ${plural(p.streak, 'den', 'dny', 'dní')} v řadě`) : null,
      h('div', { class: 'actions' },
        todayDone
          ? h('button', { type: 'button', class: 'btn', onclick: () => addClips({ projectId: p.id }) }, icon('plus'), 'Přidat')
          : h('button', { type: 'button', class: 'btn primary', onclick: () => addClips({ projectId: p.id }) }, icon('plus'), 'Dnešní vteřina'),
        p.clips ? h('a', { class: 'btn', href: `#/sestrih/${p.id}` }, icon('film'), 'Sestřih') : null)));
}
