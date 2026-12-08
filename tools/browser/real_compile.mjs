// Zkouška sestřihu na skutečných vteřinách (po převodu z 1SE): jak dlouho trvá a co z něj vyleze.
//   node tools/browser/real_compile.mjs http://localhost:8800 "Martínek" bday2025 [1080|720] [/tmp/vystup.mp4]
// Heslo bere z ONESE_PASSWORD (na localhostu "test"). Výsledek kontroluje ffprobe; snímky s popiskem uloží vedle.
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';

const [base = 'http://localhost:8800', name = 'Martínek', preset = 'all', quality = '1080', out = '/tmp/1se-real-sestrih.mp4'] = process.argv.slice(2);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'cs-CZ', timezoneId: 'Europe/Prague', acceptDownloads: true });
const p = await ctx.newPage();
p.on('pageerror', (e) => console.log('CHYBA stránky:', e.message));
await p.goto(base + '/');
await p.fill('input[type=password]', process.env.ONESE_PASSWORD || 'test');
await p.click('button[type=submit]');
await p.waitForSelector('.pagehead h1');
const boot = await p.evaluate(async () => (await fetch('server/index.php?r=/api/bootstrap')).json());
const proj = boot.projects.find((x) => x.name === name);
if (!proj) throw new Error(`projekt ${name} není`);
await p.goto(`${base}/#/sestrih/${proj.id}`);
await p.click(`button[data-preset=${preset}]`);
await p.waitForTimeout(1500);
console.log('Období:', await p.inputValue('input[aria-label=Od]'), '–', await p.inputValue('input[aria-label=Do]'), '|', (await p.textContent('.summary')).trim());
if (quality === '720') await p.click('text=720p');
const t0 = Date.now();
await p.click('text=Vytvořit sestřih');
await p.waitForSelector('.progress-card');
const timer = setInterval(async () => {
  const t = await p.textContent('.progress-card').catch(() => '');
  console.log(`  ${((Date.now() - t0) / 1000).toFixed(0)} s: ${t.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
}, 30000);
await p.waitForSelector('.result-video', { timeout: 3 * 3600 * 1000 });
clearInterval(timer);
const secs = (Date.now() - t0) / 1000;
const [dl] = await Promise.all([p.waitForEvent('download'), p.click('.result a[download]')]);
await dl.saveAs(out);
const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', out]));
const v = info.streams.find((s) => s.codec_type === 'video');
const a = info.streams.find((s) => s.codec_type === 'audio');
console.log(`Hotovo za ${(secs / 60).toFixed(1)} min: ${dl.suggestedFilename()}, ${Number(info.format.duration).toFixed(1)} s, ${v.codec_name} ${v.width}×${v.height}, `
  + `zvuk ${a ? a.codec_name : 'žádný'}, ${(Number(info.format.size) / 1e6).toFixed(0)} MB`);
await browser.close();
