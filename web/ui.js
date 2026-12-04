// Společné části rozhraní: překreslení stránky, nabídky, formuláře ve spodním panelu.
import { closeSheet, errorToast, h, icon, openSheet, sheetHead, toast } from './lib.js';

let refreshFn = () => {};
export const onRefresh = (fn) => { refreshFn = fn; };
/** Překreslí aktuální stránku (po změně dat). */
export const refreshView = () => refreshFn();

/** Nabídka akcí ve spodním panelu: actions = [{label, icon?, danger?, run}] (null se vynechá). */
export function actionSheet(title, actions) {
  openSheet(h('div', { class: 'menu-sheet' }, sheetHead(title),
    h('ul', { class: 'menu' }, actions.filter(Boolean).map((a) => h('li', null, h('button', {
      type: 'button', class: a.danger ? 'danger' : '',
      onclick: async () => { closeSheet(); try { await a.run(); } catch (e) { errorToast(e); } },
    }, a.icon ? icon(a.icon) : null, h('span', null, a.label), a.hint ? h('span', { class: 'muted small push-right' }, a.hint) : null))))));
}

/**
 * Formulář ve spodním panelu. fields = [{name, label, type: text|textarea|date|select|number, value, options: [[hodnota, popis]], hint}].
 * submit(values) – když vyhodí chybu, panel zůstane otevřený a chyba se ukáže.
 */
export function formSheet({ title, fields, submit, submitLabel = 'Uložit', extra = null, wide = false }) {
  const inputs = {};
  const err = h('p', { class: 'small bad', role: 'alert' });
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      err.textContent = '';
      const vals = {};
      for (const [k, el] of Object.entries(inputs)) vals[k] = el.type === 'checkbox' ? el.checked : el.value;
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      // když submit otevřel jiný panel, nezavírat ho
      try { await submit(vals); if (form.isConnected) closeSheet(); } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
    },
  }, sheetHead(title),
  fields.filter(Boolean).map((f) => {
    let el;
    if (f.type === 'textarea') el = h('textarea', { name: f.name, rows: f.rows || 4, placeholder: f.placeholder || '' }, f.value ?? '');
    else if (f.type === 'select') el = h('select', { name: f.name }, f.options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(f.value ?? '') }, l)));
    else if (f.type === 'checkbox') {
      el = h('input', { type: 'checkbox', name: f.name, checked: !!f.value });
      inputs[f.name] = el;
      return h('label', { class: 'toggle' }, el, h('span', null, f.label));
    } else el = h('input', { type: f.type || 'text', name: f.name, value: f.value ?? '', placeholder: f.placeholder || '', inputmode: f.inputmode || null, step: f.step || null });
    inputs[f.name] = el;
    return h('label', { class: 'field' }, h('span', { class: 'label' }, f.label), el, f.hint ? h('span', { class: 'hint small muted' }, f.hint) : null);
  }),
  extra, err,
  h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn primary' }, submitLabel), h('button', { type: 'button', class: 'btn', onclick: closeSheet }, 'Zrušit')));
  openSheet(form, { wide });
  const first = form.querySelector('input:not([type=checkbox]), textarea');
  if (first && matchMedia('(pointer: fine)').matches) first.focus();
}

/** Smazání s možností vrátit: del() smaže, restore() vrátí. */
export async function deleteWithUndo(msg, del, restore) {
  try {
    await del();
    refreshView();
    toast(msg, { label: 'Vrátit', run: async () => { try { await restore(); refreshView(); } catch (e) { errorToast(e); } } });
  } catch (e) { errorToast(e); }
}

/** Prázdná stránka s odkazem. */
export const emptyCard = (text, link = null) => h('section', { class: 'card' }, h('p', { class: 'empty' }, text), link);
