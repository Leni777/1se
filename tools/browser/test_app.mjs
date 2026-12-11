// Prohlížečové testy appky 1se (Chromium): počítač i telefon, na čisté testovací databázi.
//   node tools/browser/test_app.mjs http://localhost:8801     (spouští tools/dev.sh test)
// Opravdu se stříhá a skládá video (WebCodecs v Chromiu) z ukázek v tools/fixtures; výsledný sestřih kontroluje ffprobe.
// Snímky obrazovky se ukládají do tools/browser/shots/ (nejsou v gitu).
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';

const base = process.argv[2] || 'http://localhost:8801';
const SHOTS = new URL('./shots/', import.meta.url).pathname;
const FIX = new URL('../fixtures/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
let failed = 0;
const errors = [];

async function open(name, { phone = false } = {}) {
  const ctx = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'cs-CZ', timezoneId: 'Europe/Prague', acceptDownloads: true }
    : { viewport: { width: 1366, height: 860 }, locale: 'cs-CZ', timezoneId: 'Europe/Prague', acceptDownloads: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/401|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  return { ctx, page };
}
async function login(page) {
  await page.goto(base + '/');
  await page.fill('input[type=password]', 'test');
  await page.click('button[type=submit]');
  await page.waitForSelector('.pagehead h1');
}
const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '–', e.message.split('\n')[0]); }
};
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
const apiCall = (page, method, path, body) => page.evaluate(async ([m, p, b]) => {
  const [pp, q] = p.split('?');
  const r = await fetch(`server/index.php?r=${encodeURIComponent(pp)}${q ? '&' + q : ''}`, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
  return r.json();
}, [method, path, body]);
const toastHas = async (page, text) => {
  try { await page.waitForFunction((t) => { const el = document.getElementById('toast'); return el && !el.hidden && el.innerText.includes(t); }, text, { timeout: 8000 }); return true; } catch { return false; }
};
const settle = (page) => page.waitForFunction(() => !document.getElementById('app').classList.contains('loading'));
const gotoView = async (page, hash) => {
  await page.goto(base + '/' + hash);
  await page.waitForFunction(() => !document.getElementById('app').classList.contains('loading') && document.querySelector('.pagehead'));
};
/** Klepnutí, které otevře výběr souboru, a výběr souborů: 'soubor' z fixtures, nebo { name, from } = ten soubor pod jiným
 *  jménem (např. VID_20261110_101500.mp4 jako z telefonu – datum v názvu). */
const MIME = { mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg' };
async function pickFiles(page, clickSel, files) {
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click(clickSel)]);
  await fc.setFiles([files].flat().map((f) => (typeof f === 'string' ? FIX + f
    : { name: f.name, mimeType: MIME[f.from.split('.').pop()], buffer: readFileSync(FIX + f.from) })));
}
const sheetClosed = (page, timeout = 60000) => page.waitForFunction(() => !document.getElementById('sheet').open, null, { timeout });
const noOverflow = (page) => page.evaluate(() => document.scrollingElement.scrollWidth <= window.innerWidth + 1);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:format=duration', '-of', 'json', file]).toString();
  return JSON.parse(out);
}

// ======================================================================== počítač
const { page: p } = await open('PC');
let TODAY;
let PID;

await step('přihlášení se skrytým jménem pro správce hesel', async () => {
  await p.goto(base + '/');
  expect(await p.locator('input[name=username]').inputValue() === 'leni', 'chybí skryté jméno');
  expect(await p.locator('input[name=password]').count() === 1, 'heslo bez name=password');
  await login(p);
  TODAY = (await apiCall(p, 'GET', '/api/bootstrap')).today;
  await p.waitForSelector('.intro');
});

await step('založení projektu (jméno, narození, barva)', async () => {
  await p.click('text=Založit projekt');
  await p.fill('input[name=name]', 'Anička');
  await p.fill('input[name=birth_date]', '2023-05-10');
  await p.click('.swatch >> nth=1');
  await p.click('dialog button[type=submit]');
  await p.waitForSelector('.cal');
  const b = await apiCall(p, 'GET', '/api/bootstrap');
  PID = b.projects[0].id;
  expect(b.projects[0].name === 'Anička' && b.projects[0].color === '#7b4fd6' && b.projects[0].birth_date === '2023-05-10', JSON.stringify(b.projects));
  expect(p.url().endsWith(`#/p/${PID}`), p.url());
  await p.screenshot({ path: SHOTS + 'pc-kalendar-prazdny.png' });
});

await step('vteřina z videa natočeného na výšku: den = dnes (ne den natočení), otočení', async () => {
  await pickFiles(p, 'text=Přidat vteřinu', 'phone-rotated.mp4');
  await p.waitForSelector('dialog[open] .editor form', { timeout: 20000 });
  await p.waitForSelector('.daychips .chip[aria-pressed=true]');
  expect(await p.inputValue('input[name=day]') === TODAY, 'den má být dnešek: ' + await p.inputValue('input[name=day]'));
  // kdy bylo natočené: jen jako pomoc při výběru (v sestřihu je den z kalendáře), jiný den než den vteřiny zvýrazněný
  const taken = await p.textContent('dialog .editor .taken');
  expect(taken.includes('Video je natočené') && taken.includes('28. 11.') && taken.includes('16:30') && taken.includes('jiný den než dnes'), taken);
  expect(await p.locator('dialog .editor .taken.warn').count() === 1, 'jiný den zvýrazněný');
  expect((await p.textContent('.daychips .chip[aria-pressed=true]')).startsWith('Dnes'), 'vybraný Dnes');
  await p.waitForFunction(() => document.querySelectorAll('.strip .frame').length >= 5, null, { timeout: 15000 });
  await p.screenshot({ path: SHOTS + 'pc-editor.png' });
  await p.click('text=Uložit vteřinu');
  await sheetClosed(p);
  expect(await toastHas(p, 'Vteřina uložena'), 'oznámení');
  await p.waitForSelector(`.day[data-day="${TODAY}"].has img`);
  const { clips } = await apiCall(p, 'GET', `/api/clips?project=${PID}`);
  expect(clips[0].taken_at === null, 'čas natočení se neukládá');
  expect(clips.length === 1 && clips[0].day === TODAY && clips[0].width === 360 && clips[0].height === 640 && Math.abs(clips[0].duration - 1) < 0.05 && clips[0].thumb, JSON.stringify(clips));
});

await step('dnes už vteřina je → další video k poslednímu dni bez vteřiny (víc videí najednou, fotka, 2 s, poznámka)', async () => {
  await gotoView(p, `#/p/${PID}`);
  await pickFiles(p, 'text=Přidat vteřinu', ['landscape.webm', 'silent.webm', 'photo.jpg']);
  // víc souborů → přehled seřazený podle dne natočení; bez daného dne jsou vybrané všechny
  await p.waitForSelector('dialog[open] .chooser .pick-tile', { timeout: 20000 });
  expect(await p.locator('.pick-tile[aria-pressed=true]').count() === 3, 'všechny vybrané');
  await p.click('dialog button:has-text("Pokračovat (3)")');
  const y1 = addDays(TODAY, -1), y2 = addDays(TODAY, -2);
  for (let i = 0; i < 3; i++) {
    await p.waitForSelector(`dialog[open] h2:has-text("(${i + 1} z 3)")`, { timeout: 30000 });
    await p.waitForSelector('dialog[open] .daychips .chip[aria-pressed=true]', { timeout: 20000 });
    const d = await p.inputValue('input[name=day]');
    if (i === 0) {
      expect(d === y1, 'první k včerejšku: ' + d);
      expect((await p.textContent('.editor .hint')).includes('Dnes už Anička vteřinu má'), await p.textContent('.editor .hint'));
      expect((await p.textContent('.daychips')).includes('už má'), 'u Dnes „už má“');
      await p.click('dialog .seg button:has-text("2 s")');
      await p.fill('input[name=note]', 'Na hřišti');
      await p.fill('.strip-range', '0.5');
      expect((await p.textContent('.timeline-label')).startsWith('0:00,5 – 0:02,5'), await p.textContent('.timeline-label'));
    }
    if (i === 1) expect(d === y2, 'druhé k předevčírem (včerejšek už má z této dávky): ' + d);
    if (i === 2) {
      expect((await p.textContent('dialog .editor')).includes('Fotka'), 'fotka');
      await p.click(`.daychips .chip[data-day="${TODAY}"]`);
      expect(await p.inputValue('input[name=day]') === TODAY, 'rychlá volba Dnes');
    }
    await p.click('dialog button[type=submit]');
  }
  await sheetClosed(p);
  expect(await toastHas(p, 'Uloženo 3 vteřiny'), 'oznámení');
  const { clips } = await apiCall(p, 'GET', `/api/clips?project=${PID}&from=${y2}`);
  expect(clips.length === 4 && clips.map((c) => c.day).join() === [y2, y1, TODAY, TODAY].join(), JSON.stringify(clips.map((c) => c.day)));
  expect(clips[0].width === 480 && Math.abs(clips[0].duration - 1) < 0.05, JSON.stringify(clips[0]));
  expect(Math.abs(clips[1].duration - 2) < 0.05 && clips[1].note === 'Na hřišti' && clips[1].width === 640, JSON.stringify(clips[1]));
  expect(clips[3].width === 800 && clips[3].height === 600 && Math.abs(clips[3].duration - 1) < 0.05, JSON.stringify(clips[3]));
  if (y2.slice(0, 7) === TODAY.slice(0, 7)) await p.waitForSelector(`.day[data-day="${y2}"].has`);
  await p.screenshot({ path: SHOTS + 'pc-kalendar.png' });
});

await step('přehled: souhrn projektu, dnešní vteřina, řada dní', async () => {
  await gotoView(p, '#/');
  await p.waitForSelector('.pcard .today-badge');
  const t = await p.textContent('.pcard');
  expect(t.includes('4 vteřiny') && t.includes('3 dny v řadě'), t);
  await p.screenshot({ path: SHOTS + 'pc-prehled.png' });
});

await step('detail vteřiny: video, popisek, věk, úprava a smazání s vrácením', async () => {
  const day = addDays(TODAY, -1);
  await gotoView(p, `#/p/${PID}/${day.slice(0, 7)}`);
  await p.click(`.day[data-day="${day}"]`);
  await p.waitForSelector('dialog[open] video.clipvideo');
  const t = await p.textContent('dialog[open] .clip-sheet');
  expect(t.includes('Na hřišti') && t.includes('Anička: 3 roky'), t);
  await p.waitForFunction(() => document.querySelector('dialog video.clipvideo').readyState >= 2, null, { timeout: 10000 });
  await p.click('dialog button:has-text("Upravit")');
  expect(await p.locator('dialog [name=note]').evaluate((el) => el === document.activeElement), 'kurzor rovnou v popisku');
  await p.fill('dialog [name=note]', 'Na hřišti s Bárou');
  await p.click('dialog button[type=submit]');
  const oldCell = await p.$(`.day[data-day="${day}"]`);
  expect(await toastHas(p, 'Uloženo'), 'uloženo');
  await p.waitForFunction((el) => !el.isConnected, oldCell);  // kalendář se překreslil s novým popiskem
  await p.click(`.day[data-day="${day}"]`);
  await p.waitForSelector('dialog[open] .clipnote:has-text("s Bárou")');
  await p.click('dialog button:has-text("Smazat")');
  expect(await toastHas(p, 'Vteřina smazána'), 'smazáno');
  await p.waitForSelector(`.day[data-day="${day}"]:not(.has)`);
  await p.click('#toast button');
  await p.waitForSelector(`.day[data-day="${day}"].has`);
  // vteřina bez popisku: tlačítko Přidat popisek rovnou v detailu
  await gotoView(p, `#/p/${PID}/${TODAY.slice(0, 7)}`);
  await p.click(`.day[data-day="${TODAY}"]`);
  await p.click('dialog[open] button.addnote:has-text("Přidat popisek")');
  await p.waitForSelector('dialog[open] textarea[name=note]');
  expect(await p.locator('dialog textarea[name=note]').evaluate((el) => el === document.activeElement), 'kurzor v popisku');
  await p.click('dialog button:has-text("Zrušit")');
});

await step('prázdný den v kalendáři → přehled vybraných podle dne natočení, z toho dne vybrané', async () => {
  await gotoView(p, `#/p/${PID}/2026-11`);
  await pickFiles(p, '.day[data-day="2026-11-10"]', [{ name: 'VID_20261108_093000.webm', from: 'landscape.webm' },
    { name: 'VID_20261110_101500.mp4', from: 'portrait.mp4' }]);
  await p.waitForSelector('dialog[open] .chooser .pick-day', { timeout: 20000 });
  const days = await p.$$eval('.pick-day h3', (els) => els.map((e) => e.textContent));
  expect(days.length === 2 && days[0].includes('10. 11.') && days[0].includes('den vteřiny') && days[1].includes('8. 11.'), JSON.stringify(days));
  expect(await p.locator('.pick-day.target .pick-tile[aria-pressed=true]').count() === 1, 'soubor z toho dne vybraný');
  expect(await p.locator('.pick-tile[aria-pressed=true]').count() === 1, 'jiný den nevybraný');
  expect((await p.textContent('.chooser')).includes('soubor z toho dne je vybraný'), await p.textContent('.chooser > p'));
  await p.waitForFunction(() => document.querySelectorAll('.pick-thumb canvas').length === 2, null, { timeout: 15000 });
  expect((await p.textContent('.pick-day.target .pick-meta')).includes('10:15'), await p.textContent('.pick-day.target .pick-meta'));
  await p.screenshot({ path: SHOTS + 'pc-vyber.png' });
  await p.click('dialog button:has-text("Pokračovat (1)")');
  await p.waitForSelector('dialog[open] .editor form', { timeout: 20000 });
  expect(await p.inputValue('input[name=day]') === '2026-11-10', 'den z kalendáře');
  const taken = await p.textContent('dialog .editor .taken');
  expect(taken.includes('10. 11.') && !taken.includes('jiný den') && await p.locator('.editor .taken.warn').count() === 0, taken);
  expect(await p.locator('.daychips').count() === 0, 'u dne z kalendáře bez rychlé volby');
  await p.click('text=Uložit vteřinu');
  await sheetClosed(p);
  await p.waitForSelector('.day[data-day="2026-11-10"].has img');
});

await step('výběr ze složky po dnech (jako v 1SE): den z kalendáře nahoře, skryté a jiné soubory vynechané', async () => {
  // složka jako Fotoaparát v telefonu: datum v názvu souboru
  const tmp = mkdtempSync('/tmp/1se-camera-');
  const dir = tmp + '/Camera';
  mkdirSync(dir + '/.thumbnails', { recursive: true });
  copyFileSync(FIX + 'portrait.mp4', dir + '/VID_20261112_101500.mp4');
  copyFileSync(FIX + 'landscape.webm', dir + '/VID_20261112_183000.webm');
  copyFileSync(FIX + 'silent.webm', dir + '/VID_20261111_090000.webm');
  copyFileSync(FIX + 'photo.jpg', dir + '/IMG_20261112_120000.jpg');
  copyFileSync(FIX + 'photo.jpg', dir + '/.thumbnails/123.jpg');
  copyFileSync(FIX + 'portrait.mp4', dir + '/.trashed-1765000000-VID_20261112_100000.mp4');
  writeFileSync(dir + '/poznamky.txt', 'x');
  await gotoView(p, `#/p/${PID}/2026-11`);
  await p.check('label.toggle:has-text("po dnech") input');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('.day[data-day="2026-11-12"]')]);
  await fc.setFiles(dir);
  await p.waitForSelector('dialog[open] h2:has-text("Videa po dnech")', { timeout: 20000 });
  const secs = await p.$$eval('.pick-day', (els) => els.map((e) => [e.dataset.day, e.querySelectorAll('.pick-tile').length]));
  expect(JSON.stringify(secs) === JSON.stringify([['2026-11-12', 3], ['2026-11-11', 1]]), JSON.stringify(secs));
  expect(await p.locator('.pick-tile[aria-pressed=true]').count() === 0, 'víc souborů z toho dne → vybere sama');
  const times = await p.$$eval('.pick-day.target .pick-meta', (els) => els.map((e) => e.textContent));
  expect(times[0].startsWith('18:30') && times[1].startsWith('12:00') && times[2].startsWith('10:15'), JSON.stringify(times));
  await p.waitForFunction(() => document.querySelectorAll('.pick-thumb canvas').length === 4, null, { timeout: 15000 });
  await p.click('.pick-day.target .pick-tile >> nth=0');
  await p.click('dialog button:has-text("Pokračovat (1)")');
  await p.waitForSelector('dialog[open] .editor form', { timeout: 20000 });
  expect(await p.inputValue('input[name=day]') === '2026-11-12', 'den z kalendáře');
  const taken = await p.textContent('dialog .editor .taken');
  expect(taken.includes('12. 11.') && taken.includes('18:30') && !taken.includes('jiný den'), taken);
  await p.click('dialog button:has-text("Zrušit")');
  await sheetClosed(p);
  await p.uncheck('label.toggle:has-text("po dnech") input');
  rmSync(tmp, { recursive: true, force: true });
});

await step('nahrazení vteřiny jiným videem', async () => {
  await p.click('.day[data-day="2026-11-10"]');
  await p.waitForSelector('dialog[open] video.clipvideo');
  const before = (await apiCall(p, 'GET', `/api/clips?project=${PID}&from=2026-11-10&to=2026-11-10`)).clips[0];
  await pickFiles(p, 'dialog button:has-text("Nahradit")', 'landscape.webm');
  await p.waitForSelector('dialog[open] h2:has-text("Nahradit vteřinu")', { timeout: 20000 });
  await p.waitForSelector('dialog[open] .editor form', { timeout: 20000 });
  await p.click('dialog button[type=submit]:has-text("Nahradit")');
  await sheetClosed(p);
  const after = (await apiCall(p, 'GET', `/api/clips?project=${PID}&from=2026-11-10&to=2026-11-10`)).clips;
  expect(after.length === 1 && after[0].id !== before.id && after[0].width === 640, JSON.stringify(after));
  const trash = await apiCall(p, 'GET', '/api/trash');
  expect(trash.clips.some((c) => c.id === before.id), 'nahrazená v koši');
});

await step('přehrání měsíce', async () => {
  await gotoView(p, `#/p/${PID}/2026-11`);
  await p.click('text=Přehrát měsíc');
  await p.waitForSelector('dialog[open] .pv-stage .pv.on');
  await p.waitForFunction(() => document.querySelector('.pv-label b')?.textContent.includes('2026'), null, { timeout: 10000 });
  await p.waitForFunction(() => /2 \/ 2|Konec/.test(document.querySelector('dialog .actions .num')?.textContent || ''), null, { timeout: 15000 });
  await p.keyboard.press('Escape');
  await sheetClosed(p, 5000);
});

await step('výběr měsíce', async () => {
  await gotoView(p, `#/p/${PID}`);
  await p.click('.month-btn');
  await p.waitForSelector('dialog[open] .mcell.has');
  await p.click('dialog .mcell:has-text("lis")');
  await p.waitForFunction(() => location.hash.endsWith('/2026-11'));
  await p.waitForSelector('.cal h2:has-text("Listopad 2026")');
});

let compiled = null;
await step('sestřih celého projektu: Full HD, datum, věk, zvuk (H.264 + AAC)', async () => {
  await gotoView(p, `#/sestrih/${PID}`);
  await p.click('button[data-preset=all]');
  await p.waitForFunction(() => /5 vteřin/.test(document.querySelector('.summary').textContent));
  expect((await p.textContent('.seg button[aria-pressed=true]')) === 'Automaticky', 'formát automaticky');
  expect((await p.textContent('.hint')).includes('na šířku'), 'většina na šířku: ' + await p.textContent('.hint'));
  // od jedněch narozenin do druhých (Anička 10. 5.)
  const y = Number(TODAY.slice(0, 4)) - (TODAY.slice(5) < '05-10' ? 1 : 0);
  await p.click(`button[data-preset=bday${y}]`);
  expect(await p.inputValue('input[aria-label=Od]') === `${y}-05-10` && await p.inputValue('input[aria-label=Do]') === `${y + 1}-05-10`, 'narozeniny → narozeniny');
  expect((await p.textContent(`button[data-preset=bday${y}]`)) === `Narozeniny ${y} → ${y + 1}`, await p.textContent(`button[data-preset=bday${y}]`));
  expect(await p.locator(`button[data-preset=bday${y - 1}]`).count() === 0, 'starší rok bez vteřin se nenabízí');
  await p.waitForFunction(() => /5 vteřin/.test(document.querySelector('.summary').textContent));
  await p.click('button[data-preset=all]');
  await p.waitForFunction(() => /5 vteřin/.test(document.querySelector('.summary').textContent));
  await p.screenshot({ path: SHOTS + 'pc-sestrih.png' });
  await p.click('text=Vytvořit sestřih');
  await p.waitForSelector('.progress-card');
  await p.waitForSelector('.result-video', { timeout: 120000 });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.result a[download]')]);
  compiled = '/tmp/1se-test-sestrih.mp4';
  await dl.saveAs(compiled);
  expect(dl.suggestedFilename().startsWith('anicka-2026-11-'), dl.suggestedFilename());
  const info = probe(compiled);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  // 28. 11. 1 s + 10. 11. (nahrazená) 1 s + předevčírem 2 s + včera 1 s + dnes fotka 1 s
  expect(v && v.codec_name === 'h264' && v.width === 1920 && v.height === 1080, JSON.stringify(info));
  expect(a && a.codec_name === 'aac', 'zvuk AAC: ' + JSON.stringify(info));
  expect(Math.abs(Number(info.format.duration) - 6) < 0.1, 'délka ' + info.format.duration);
  await p.screenshot({ path: SHOTS + 'pc-sestrih-hotovo.png' });
});

await step('popisek v sestřihu = den z kalendáře, ne den natočení', async () => {
  const label = await p.evaluate(async (td) => {
    const { clipLabel } = await import('./compile.js');
    return clipLabel({ day: td, taken_at: '2026-11-28T15:30:00Z' }, { name: 'Anička', birth_date: '2023-05-10' }, { date: true, age: false, name: true });
  }, TODAY);
  const [y, mo, d] = TODAY.split('-').map(Number);
  expect(label[0] === `${d}. ${mo}. ${y}` && label[1] === 'Anička', JSON.stringify(label));
});

await step('popisky ve videu: jdou vypnout, dlouhý se zalomí', async () => {
  const r = await p.evaluate(async (td) => {
    const { clipLabel } = await import('./compile.js');
    const { wrapText } = await import('./media.js');
    const c = { day: td, note: '  Pečení perníčků s tátou  ' };
    const pp = { name: 'Martínek', birth_date: '2021-12-11' };
    const ctx = new OffscreenCanvas(10, 10).getContext('2d');
    ctx.font = '500 40px sans-serif';
    return {
      on: clipLabel(c, pp, { date: true, age: true, name: false, note: true }),
      off: clipLabel(c, pp, { date: true, age: true, name: false, note: false }),
      empty: clipLabel({ day: td, note: '' }, pp, { date: false, age: false, name: false, note: true }),
      wrapped: wrapText(ctx, 'slovo '.repeat(60), 400),
    };
  }, TODAY);
  expect(r.on.length === 3 && r.on[2].caption === 'Pečení perníčků s tátou', JSON.stringify(r.on));
  expect(r.off.length === 2 && r.off.every((l) => typeof l === 'string'), JSON.stringify(r.off));
  expect(r.empty.length === 0, JSON.stringify(r.empty));
  expect(r.wrapped.length === 3 && r.wrapped[2].endsWith('…'), JSON.stringify(r.wrapped));
});

await step('narozeniny → narozeniny: všechny roky od narození', async () => {
  const years = await p.evaluate(async () => {
    const { birthdayYears } = await import('./compile.js');
    return birthdayYears('2021-12-11', '2026-12-08', '2021-12-11').map(([k, label, range]) => [k, label, ...range()]);
  });
  expect(years.length === 5, JSON.stringify(years));
  expect(JSON.stringify(years[0]) === JSON.stringify(['bday2025', 'Narozeniny 2025 → 2026', '2025-12-11', '2026-12-11']), JSON.stringify(years[0]));
  expect(JSON.stringify(years[4]) === JSON.stringify(['bday2021', 'Narození → 1. narozeniny', '2021-12-11', '2022-12-11']), JSON.stringify(years[4]));
});

await step('sestřih na výšku 720p bez zvuku, jen tento měsíc', async () => {
  await p.click('text=Udělat jiný');
  expect(await p.locator('label.toggle:has-text("Popisky ve videu") input').isChecked(), 'popisky ve videu zapnuté');
  await p.click('button[data-preset=month]');
  await p.click('.seg button[data-v=portrait]');
  await p.click('.seg button[data-v="720"]');
  await p.click('label.toggle:has-text("Se zvukem")');
  await p.waitForFunction(() => !document.querySelector('button.big').disabled);
  await p.click('text=Vytvořit sestřih');
  await p.waitForSelector('.result-video', { timeout: 120000 });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.result a[download]')]);
  await dl.saveAs('/tmp/1se-test-sestrih2.mp4');
  const info = probe('/tmp/1se-test-sestrih2.mp4');
  const v = info.streams.find((s) => s.codec_type === 'video');
  expect(v.width === 720 && v.height === 1280 && !info.streams.some((s) => s.codec_type === 'audio'), JSON.stringify(info));
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('1se:compile:')))));
  expect(saved.orientation === 'portrait' && saved.audio === false, JSON.stringify(saved));
});

await step('zrušení rozdělaného sestřihu', async () => {
  await p.click('text=Udělat jiný');
  await p.click('button[data-preset=all]');
  await p.waitForFunction(() => !document.querySelector('button.big').disabled);
  await p.click('text=Vytvořit sestřih');
  await p.waitForSelector('.progress-card');
  await p.click('.progress-card button:has-text("Zrušit")');
  expect(await toastHas(p, 'Sestřih zrušen'), 'zrušeno');
  await p.waitForSelector('text=Vytvořit sestřih');
});

await step('druhý projekt a přesun vteřiny', async () => {
  await gotoView(p, '#/');
  await p.click('text=Nový projekt');
  await p.fill('input[name=name]', 'Bára');
  expect(await p.locator('select[name=orientation]').count() === 0, 'formát se u projektu nenastavuje');
  await p.click('dialog button[type=submit]');
  await p.waitForSelector('.cal');
  const b = await apiCall(p, 'GET', '/api/bootstrap');
  const ba = b.projects.find((x) => x.name === 'Bára');
  expect(ba && ba.color !== b.projects[0].color, 'jiná barva: ' + JSON.stringify(b.projects));
  await gotoView(p, `#/p/${PID}`);
  await p.click(`.day[data-day="${TODAY}"]`);
  await p.click('dialog button[aria-label=Možnosti]');
  await p.click('text=Přesunout k jinému projektu');
  await p.selectOption('dialog select[name=project_id]', String(ba.id));
  await p.click('dialog button[type=submit]');
  expect(await toastHas(p, 'Přesunuto'), 'přesunuto');
  const { clips } = await apiCall(p, 'GET', `/api/clips?project=${ba.id}`);
  expect(clips.length === 1 && clips[0].day === TODAY, JSON.stringify(clips));
});

await step('nastavení: připomínka, pořadí projektů, koš', async () => {
  await gotoView(p, '#/nastaveni');
  await p.selectOption('select[aria-label="Hodina připomínky"]', '21');
  expect(await toastHas(p, 'Uloženo'), 'uloženo');
  expect((await apiCall(p, 'GET', '/api/bootstrap')).reminder.hour === 21, 'hodina');
  await p.click('button[aria-label=Níž]');
  await p.waitForFunction(() => document.querySelector('ul.plist li')?.textContent.startsWith('Bára'));
  await p.screenshot({ path: SHOTS + 'pc-nastaveni.png' });
  await p.click('a:has-text("Koš")');
  await p.waitForSelector('ul.trash li');
  await p.click('ul.trash li >> button:has-text("Obnovit")');
  expect(await toastHas(p, 'obnovena'), 'obnoveno');
});

// ======================================================================== telefon
const { page: m } = await open('telefon', { phone: true });
await step('telefon: přehled se dvěma projekty', async () => {
  await login(m);
  await m.waitForSelector('.pcard >> nth=1');
  expect(await noOverflow(m), 'vodorovné přetečení');
  await m.screenshot({ path: SHOTS + 'tel-prehled.png' });
});

await step('telefon: kalendář se vejde', async () => {
  await gotoView(m, `#/p/${PID}/2026-11`);
  expect(await noOverflow(m), 'vodorovné přetečení');
  const w = await m.evaluate(() => document.querySelector('.day[data-day="2026-11-10"]').getBoundingClientRect().width);
  expect(w >= 40, 'buňka dne ' + w);
  await m.screenshot({ path: SHOTS + 'tel-kalendar.png' });
});

await step('telefon: přidání vteřiny prstem', async () => {
  await gotoView(m, `#/p/${PID}`);
  await pickFiles(m, 'text=Přidat vteřinu', 'landscape.webm');
  await m.waitForSelector('dialog[open] .editor form', { timeout: 20000 });
  await m.waitForFunction(() => document.querySelectorAll('.strip .frame').length >= 5, null, { timeout: 15000 });
  const box = await m.locator('.strip').boundingBox();
  await m.touchscreen.tap(box.x + box.width * 0.9, box.y + box.height / 2);
  const label = await m.textContent('.timeline-label');
  expect(label.startsWith('0:04,0'), 'klepnutí na konec pásu: ' + label);
  await m.fill('input[name=day]', addDays(TODAY, -3));
  expect(await noOverflow(m), 'vodorovné přetečení');
  await m.screenshot({ path: SHOTS + 'tel-editor.png' });
  await m.click('text=Uložit vteřinu');
  await sheetClosed(m);
  const { clips } = await apiCall(m, 'GET', `/api/clips?project=${PID}&from=${addDays(TODAY, -3)}&to=${addDays(TODAY, -3)}`);
  expect(clips.length === 1, JSON.stringify(clips));
});

await step('telefon: přehled vybraných souborů, jen videa', async () => {
  await gotoView(m, `#/p/${PID}`);
  await m.check('label.toggle:has-text("jen videa") input');
  await pickFiles(m, 'text=Přidat vteřinu', [{ name: `VID_${TODAY.replaceAll('-', '')}_081500.mp4`, from: 'portrait.mp4' },
    { name: 'VID_20261108_093000.webm', from: 'landscape.webm' }, { name: 'IMG_20261108_100000.jpg', from: 'photo.jpg' }]);
  expect(await m.evaluate(() => document.getElementById('picker').accept) === 'video/*', 'jen videa ve výběru');
  await m.waitForSelector('dialog[open] .chooser .pick-tile');
  await m.waitForFunction(() => document.querySelectorAll('.pick-thumb canvas').length === 3, null, { timeout: 15000 });
  expect(await noOverflow(m), 'vodorovné přetečení');
  await m.screenshot({ path: SHOTS + 'tel-vyber.png' });
  await m.click('dialog button:has-text("Zrušit")');
  await sheetClosed(m);
  await m.uncheck('label.toggle:has-text("jen videa") input');
  expect(await m.evaluate(() => localStorage.getItem('1se:onlyVideos')) === 'false', 'volba se pamatuje');
});

await step('telefon: velká složka (2000 souborů) – dny se dokreslují při posouvání', async () => {
  const tmp = mkdtempSync('/tmp/1se-camera-big-');
  const dir = tmp + '/Camera';
  mkdirSync(dir, { recursive: true });
  const v = readFileSync(FIX + 'portrait.mp4');
  for (let i = 0; i < 2000; i++) {  // 2 videa denně, 1000 dní dozadu
    const d = new Date(Date.UTC(2026, 11, 10) - Math.floor(i / 2) * 86400000);
    const ymd = d.toISOString().slice(0, 10).replaceAll('-', '');
    writeFileSync(`${dir}/VID_${ymd}_${i % 2 ? '18' : '09'}0000.mp4`, v);
  }
  await gotoView(m, `#/p/${PID}`);
  await m.check('label.toggle:has-text("po dnech") input');
  const t0 = Date.now();
  const [fc] = await Promise.all([m.waitForEvent('filechooser'), m.click('text=Přidat vteřinu')]);
  await fc.setFiles(dir);
  await m.waitForSelector('dialog[open] .pick-day', { timeout: 30000 });
  const first = await m.locator('.pick-day').count();
  expect(first > 10 && first < 100, 'nejdřív jen část dní: ' + first);
  expect(await m.locator('.pick-thumb canvas').count() < 40, 'náhledy jen viditelných');
  await m.evaluate(() => { const d = document.getElementById('sheet'); d.scrollTop = d.scrollHeight; });
  await m.waitForFunction((n) => document.querySelectorAll('.pick-day').length > n, first, { timeout: 10000 });
  expect(await noOverflow(m), 'vodorovné přetečení');
  console.log(`     (2000 souborů: první dny za ${Date.now() - t0} ms)`);
  await m.click('dialog button:has-text("Zrušit")');
  await sheetClosed(m);
  await m.uncheck('label.toggle:has-text("po dnech") input');
  rmSync(tmp, { recursive: true, force: true });
});

await step('telefon: sestřih', async () => {
  await gotoView(m, `#/sestrih/${PID}`);
  await m.waitForSelector('.summary b');
  expect(await noOverflow(m), 'vodorovné přetečení');
  await m.screenshot({ path: SHOTS + 'tel-sestrih.png', fullPage: true });
});

await browser.close();
if (errors.length) { failed++; console.log('Chyby na stránce:\n  ' + errors.join('\n  ')); }
console.log(failed ? `Prohlížeč: ${failed} chyb` : 'Prohlížeč: vše prošlo');
process.exit(failed ? 1 : 0);
