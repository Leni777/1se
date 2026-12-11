// Práce s videem přímo v prohlížeči (knihovna Mediabunny nad WebCodecs, bez serveru):
// rozbor videa, náhledy, vystřižení vteřiny (i z fotky) a sestřih vteřin do jednoho videa.
// Výstup je MP4 s H.264 + AAC (přehraje každý telefon i WhatsApp); kde prohlížeč H.264 neumí, VP9/AV1 + Opus.
import * as MB from 'mediabunny';

export const FPS = 30;
const AUDIO_RATE = 48000;
const THUMB_SIDE = 480;

/** Umí prohlížeč pracovat s videem? (WebCodecs: Chrome, Edge, Safari 16.4+, Firefox 130+) */
export const supported = () => typeof VideoEncoder === 'function' && typeof VideoDecoder === 'function';

const even = (x) => Math.max(2, Math.round(x / 2) * 2);
const abortError = () => new DOMException('Zrušeno', 'AbortError');

// ---------- kodeky ----------
let aacPromise = null;
/** AAC: nativně (Chrome na Androidu, Windows, Mac), jinak doplněk (WebAssembly) – načte se jen, když je potřeba. */
function ensureAac() {
  aacPromise ??= (async () => {
    if (await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE })) return true;
    try {
      const m = await import('./ext/mediabunny-aac-encoder.js');
      m.registerAacEncoder();
    } catch (e) { console.warn('AAC doplněk se nenačetl', e); return false; }
    return MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE });
  })();
  return aacPromise;
}

const codecCache = new Map();
export function pickCodecs(width, height) {
  const key = `${width}x${height}`;
  if (!codecCache.has(key)) {
    codecCache.set(key, (async () => {
      const video = await MB.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height });
      if (!video) throw new Error('Tento prohlížeč neumí vytvářet video. Zkus aktuální Chrome.');
      const audio = (await ensureAac()) ? 'aac' : await MB.getFirstEncodableAudioCodec(['opus'], { numberOfChannels: 2, sampleRate: AUDIO_RATE });
      return { video, audio };
    })());
  }
  return codecCache.get(key);
}

const openInput = (blob) => new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });

async function toJpeg(canvas, quality = 0.82) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Náhled se nepodařilo vytvořit'))), 'image/jpeg', quality));
}

function newCanvas(w, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Rozměr zmenšený tak, aby delší strana měla nejvýš max (sudá čísla – kodéry to chtějí). */
function fitSize(w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  return [even(w * s), even(h * s)];
}

// ---------- rozbor vybraného souboru ----------
const isImage = (file) => /^image\//.test(file.type) || /\.(jpe?g|png|webp|heic|gif)$/i.test(file.name || '');

/**
 * Co je ve vybraném souboru: délka, rozměr, zvuk. Fotka = vteřina ze statického obrázku.
 * (Kdy bylo natočené, viz takenAt – jen pomoc při výběru, den vteřiny je den, ke kterému ji Lenka přidá, jako v 1SE.)
 */
export async function probe(file) {
  if (isImage(file)) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bmp) throw new Error('Tenhle obrázek prohlížeč neumí otevřít');
    const r = { kind: 'image', duration: 0, start: 0, width: bmp.width, height: bmp.height, hasAudio: false };
    bmp.close();
    return r;
  }
  const input = openInput(file);
  try {
    const vt = await input.getPrimaryVideoTrack().catch(() => null);
    if (!vt) throw new Error('V souboru není video, které by prohlížeč uměl přečíst');
    if (!(await vt.canDecode())) throw new Error(`Tohle video prohlížeč neumí přehrát (formát ${vt.codec || 'neznámý'})`);
    const [width, height, duration, start, at] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight(), input.computeDuration(),
      input.getFirstTimestamp(), input.getPrimaryAudioTrack().catch(() => null)]);
    return { kind: 'video', duration: Math.max(0, duration - Math.max(0, start)), start: Math.max(0, start), width, height, hasAudio: !!at };
  } finally {
    input.dispose();
  }
}

// ---------- kdy byl soubor natočený (jen jako pomoc při výběru – den vteřiny je den, ke kterému ji Lenka přidá) ----------
const plausible = (d) => d instanceof Date && !Number.isNaN(+d) && d.getFullYear() >= 2001 && +d <= Date.now() + 86400000;

/** „2025:12:20 17:54:40“ (EXIF, místní čas) → Date */
function exifTime(s) {
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** Datum pořízení fotky z EXIF (JPEG: DateTimeOriginal, jinak DateTime). */
export function exifDate(buf) {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return null;
  let p = 2;
  while (p + 4 <= v.byteLength) {
    const marker = v.getUint16(p);
    const len = v.getUint16(p + 2);
    if (marker === 0xffe1 && p + 10 <= v.byteLength && v.getUint32(p + 4) === 0x45786966) {  // „Exif“
      const t = p + 10;  // začátek TIFF
      const le = v.getUint16(t) === 0x4949;
      const u16 = (o) => v.getUint16(t + o, le);
      const u32 = (o) => v.getUint32(t + o, le);
      const ascii = (o, n) => { let s = ''; for (let i = 0; i < n - 1 && t + o + i < v.byteLength; i++) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
      const tags = (ifd) => {
        const out = {};
        if (t + ifd + 2 > v.byteLength) return out;
        const n = u16(ifd);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (t + e + 12 > v.byteLength) break;
          const tag = u16(e), count = u32(e + 4);
          out[tag] = tag === 0x8769 ? u32(e + 8) : u16(e + 2) === 2 && count > 4 ? ascii(u32(e + 8), count) : null;
        }
        return out;
      };
      try {
        const ifd0 = tags(u32(4));
        const sub = ifd0[0x8769] ? tags(ifd0[0x8769]) : {};
        return exifTime(sub[0x9003]) || exifTime(sub[0x9004]) || exifTime(ifd0[0x0132]);
      } catch { return null; }
    }
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;  // obraz začal, EXIF nebude
    p += 2 + len;
  }
  return null;
}

/** Datum z názvu souboru z telefonu: VID_20251220_175440.mp4, IMG_20250524_161536, PXL_…, VID-20251220-WA0001 (jen den). */
export function nameDate(name) {
  const m = /(?:^|\D)(20\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/.exec(name || '');
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const w = /(?:^|\D)(20\d{2})(\d{2})(\d{2})-WA\d/.exec(name || '');
  return w ? new Date(+w[1], +w[2] - 1, +w[3], 12) : null;
}

/** Rychle, bez čtení souboru (pro celou složku): z názvu souboru, jinak datum souboru. { date, time } | null */
export function quickTaken(file) {
  const n = nameDate(file.name);
  if (plausible(n)) return { date: n, time: !/-WA\d/.test(file.name) };
  const d = file.lastModified ? new Date(file.lastModified) : null;
  return plausible(d) ? { date: d, time: true } : null;
}

/** Kdy byl soubor natočený / vyfocený: z videa, z EXIF fotky, z názvu souboru, nakonec datum souboru. { date, time } | null */
export async function takenAt(file) {
  let d = null, time = true;
  if (isImage(file)) {
    d = exifDate(await file.slice(0, 256 * 1024).arrayBuffer().catch(() => new ArrayBuffer(0)));
  } else {
    const input = openInput(file);
    try {
      const tags = await input.getMetadataTags();
      d = tags.creationTime || tags.date || null;
    } catch { /* bez metadat */ } finally { input.dispose(); }
  }
  if (!plausible(d)) {
    d = nameDate(file.name);
    if (d && /-WA\d/.test(file.name)) time = false;
  }
  if (!plausible(d) && file.lastModified) d = new Date(file.lastModified);
  return plausible(d) ? { date: d, time } : null;
}

/** Malý náhled souboru pro přehled vybraných (canvas) a délka videa. */
export async function thumbnail(file, side = 200) {
  if (isImage(file)) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const [w, h] = fitSize(bmp.width, bmp.height, side);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(bmp, 0, 0, w, h);
    bmp.close();
    return { canvas: c, duration: 0 };
  }
  const input = openInput(file);
  try {
    const vt = await input.getPrimaryVideoTrack();
    if (!vt || !(await vt.canDecode())) return { canvas: null, duration: 0 };
    const [dw, dh, duration, first] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight(), input.computeDuration(), input.getFirstTimestamp()]);
    const [w, h] = fitSize(dw, dh, side);
    const sink = new MB.CanvasSink(vt, { width: w, height: h, fit: 'fill' });
    const wc = await sink.getCanvas(first + Math.min(0.5, (duration - first) / 2));
    let canvas = null;
    if (wc) {
      canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(wc.canvas, 0, 0);
    }
    return { canvas, duration: Math.max(0, duration - Math.max(0, first)) };
  } finally {
    input.dispose();
  }
}

/** Políčka pro časovou osu editoru: count snímků rovnoměrně po celé délce. */
export async function filmstrip(file, { count = 8, height = 64, duration, start = 0 }) {
  if (isImage(file)) return [];
  const input = openInput(file);
  try {
    const vt = await input.getPrimaryVideoTrack();
    const [dw, dh] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight()]);
    const sink = new MB.CanvasSink(vt, { width: even((dw / dh) * height), height: even(height), fit: 'fill' });
    const times = Array.from({ length: count }, (_, i) => start + ((i + 0.5) * duration) / count);
    const out = [];
    for await (const wc of sink.canvasesAtTimestamps(times)) out.push(wc ? wc.canvas : null);
    return out;
  } finally {
    input.dispose();
  }
}

// ---------- vystřižení vteřiny ----------

/** Délka a náhled hotové vteřiny (zároveň kontrola, že jde přečíst). */
async function clipInfo(blob) {
  const input = openInput(blob);
  try {
    const vt = await input.getPrimaryVideoTrack();
    const [dw, dh, duration, first] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight(), input.computeDuration(), input.getFirstTimestamp()]);
    const [tw, th] = fitSize(dw, dh, THUMB_SIDE);
    const sink = new MB.CanvasSink(vt, { width: tw, height: th, fit: 'fill' });
    const wc = await sink.getCanvas(first + Math.min(0.4, (duration - first) / 2));
    const thumb = wc ? await toJpeg(wc.canvas) : null;
    return { duration: Math.round((duration - Math.max(0, first)) * 1000) / 1000, width: dw, height: dh, thumb };
  } finally {
    input.dispose();
  }
}

/**
 * Z vybraného videa vystřihne úsek [start, start + length) a převede ho na menší MP4 (delší strana max 1920,
 * 30 snímků/s, otočení podle telefonu „zapečené“ do obrazu). Z fotky udělá statické video dané délky.
 * Vrací { blob, thumb, width, height, duration }.
 */
export async function makeClip(file, { start = 0, length = 1, maxSide = 1920, onProgress = null, signal = null } = {}) {
  if (signal?.aborted) throw abortError();
  if (isImage(file)) return makeStill(file, { length, maxSide, onProgress });
  const input = openInput(file);
  try {
    const vt = await input.getPrimaryVideoTrack();
    const [dw, dh, first] = await Promise.all([vt.getDisplayWidth(), vt.getDisplayHeight(), input.getFirstTimestamp()]);
    const [width, height] = fitSize(dw, dh, maxSide);
    const codecs = await pickCodecs(width, height);
    const target = new MB.BufferTarget();
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const from = Math.max(0, first) + start;
    const conv = await MB.Conversion.init({
      input,
      output,
      trim: { start: from, end: from + length },
      video: { width, height, fit: 'fill', codec: codecs.video, quality: MB.QUALITY_HIGH, frameRate: FPS, forceTranscode: true, allowRotationMetadata: false },
      audio: codecs.audio ? { codec: codecs.audio, quality: MB.QUALITY_HIGH, numberOfChannels: 2, sampleRate: AUDIO_RATE, forceTranscode: true } : { discard: true },
    });
    if (!conv.isValid || !conv.utilizedTracks.some((t) => t.type === 'video')) {
      throw new Error('Video nejde převést: ' + (conv.discardedTracks.map((d) => d.reason).join(', ') || 'neznámý důvod'));
    }
    if (onProgress) conv.onProgress = (p) => onProgress(Math.min(1, p));
    const abort = () => { conv.cancel(); };
    signal?.addEventListener('abort', abort);
    try {
      await conv.execute();
    } finally {
      signal?.removeEventListener('abort', abort);
    }
    if (signal?.aborted) throw abortError();
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const info = await clipInfo(blob);
    return { blob, ...info };
  } finally {
    input.dispose();
  }
}

/** Fotka → statické video (bez zvuku) dané délky. */
async function makeStill(file, { length = 1, maxSide = 1920, onProgress = null }) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const [width, height] = fitSize(bmp.width, bmp.height, maxSide);
  const canvas = newCanvas(width, height);
  canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
  bmp.close();
  const codecs = await pickCodecs(width, height);
  const target = new MB.BufferTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const src = new MB.CanvasSource(canvas, { codec: codecs.video, quality: MB.QUALITY_HIGH });
  output.addVideoTrack(src, { frameRate: FPS });
  await output.start();
  const n = Math.max(1, Math.round(length * FPS));
  for (let i = 0; i < n; i++) {
    await src.add(i / FPS, 1 / FPS);
    onProgress?.((i + 1) / n);
  }
  await output.finalize();
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  return { blob, ...(await clipInfo(blob)) };
}

// ---------- stažení vteřin (s mezipamětí v telefonu) ----------
const CLIP_CACHE = '1se-clips';

/** Stáhne video vteřiny; podruhé ho vezme z mezipaměti (pod stejným id se video nikdy nemění). */
export async function fetchClip(url, { signal = null } = {}) {
  let cache = null;
  try {
    cache = await caches.open(CLIP_CACHE);
    const hit = await cache.match(url);
    if (hit) return await hit.blob();
  } catch { cache = null; }
  let res = null;
  for (let attempt = 0; attempt < 3; attempt++) {  // WEDOS občas na chvilku vrátí 50x
    try {
      res = await fetch(url, { credentials: 'same-origin', signal });
    } catch (e) {
      if (signal?.aborted) throw abortError();
      if (attempt === 2) throw new Error('Vteřinu se nepodařilo stáhnout (bez připojení?)');
      await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1)));
      continue;
    }
    if (![502, 503, 504].includes(res.status) || attempt === 2) break;
    await new Promise((ok) => setTimeout(ok, 1500 * (attempt + 1)));
  }
  if (!res.ok) throw new Error(`Vteřinu se nepodařilo stáhnout (chyba ${res.status})`);
  if (cache) { try { await cache.put(url, res.clone()); } catch { /* plná paměť – nevadí */ } }
  return res.blob();
}

/** Uloží právě nahranou vteřinu rovnou do mezipaměti (sestřih ji nebude stahovat znovu). */
export async function cacheClip(url, blob) {
  try {
    const cache = await caches.open(CLIP_CACHE);
    await cache.put(url, new Response(blob, { headers: { 'content-type': 'video/mp4', 'content-length': String(blob.size) } }));
  } catch { /* nevadí */ }
}

// ---------- sestřih ----------

/** Snímek do výstupu: stejný poměr stran → vyplnit; jiný (video na výšku v sestřihu na šířku) → celé video na rozmazaném pozadí. */
function drawFrame(ctx, src, W, H, bg) {
  const sw = src.width, sh = src.height;
  if (!sw || !sh) return;
  const ratio = (sw / sh) / (W / H);
  if (ratio > 0.86 && ratio < 1.16) {
    const s = Math.max(W / sw, H / sh);
    ctx.drawImage(src, (W - sw * s) / 2, (H - sh * s) / 2, sw * s, sh * s);
    return;
  }
  const b = bg.getContext('2d');
  const bs = Math.max(bg.width / sw, bg.height / sh);
  b.filter = 'blur(2px)';
  b.drawImage(src, (bg.width - sw * bs) / 2, (bg.height - sh * bs) / 2, sw * bs, sh * bs);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(bg, 0, 0, W, H);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(0, 0, W, H);
  const s = Math.min(W / sw, H / sh);
  ctx.drawImage(src, (W - sw * s) / 2, (H - sh * s) / 2, sw * s, sh * s);
}

/** Popisek vlevo dole (datum, věk). První řádek větší. */
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Text rozdělený na řádky do šířky maxW (nejvýš max řádků, pak „…“). */
export function wrapText(ctx, text, maxW, max = 3) {
  const out = [];
  for (const para of String(text).split(/\n+/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxW) { out.push(line); line = word; } else line = next;
    }
    if (line) out.push(line);
  }
  if (out.length > max) {
    let last = out[max - 1];
    while (last && ctx.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    out.splice(max - 1, out.length, `${last.trimEnd()}…`);
  }
  return out;
}

/**
 * Text vteřiny vlevo dole: první řádek větší (datum), další menší (jméno · věk), popisek ({ caption }) menší
 * a zalomený do šířky videa.
 */
function drawLabel(ctx, lines, W, H) {
  if (!lines.length) return;
  const fs = Math.round(Math.min(W, H) * 0.052);
  const small = Math.round(fs * 0.72);
  const x = Math.round(fs * 0.8);
  ctx.save();
  const rows = [];
  lines.forEach((l, i) => {
    if (typeof l === 'string') rows.push({ text: l, size: i === 0 ? fs : small, weight: i === 0 ? 650 : 500 });
    else {
      ctx.font = `500 ${small}px ${FONT}`;
      for (const t of wrapText(ctx, l.caption, W - 2 * x)) rows.push({ text: t, size: small, weight: 500 });
    }
  });
  let y = H - Math.round(fs * 0.85);
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = fs * 0.35;
  ctx.shadowOffsetY = fs * 0.06;
  ctx.textBaseline = 'alphabetic';
  for (let i = rows.length - 1; i >= 0; i--) {
    ctx.font = `${rows[i].weight} ${rows[i].size}px ${FONT}`;
    ctx.fillText(rows[i].text, x, y);
    y -= Math.round(rows[i].size * 1.3);
  }
  ctx.restore();
}

/** Zvuk jedné vteřiny přesně na délku len (s krátkým roztmíváním, ať na střihu necvaká). Bez zvuku = ticho. */
async function clipAudio(at, from, len) {
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.round(len * AUDIO_RATE)), AUDIO_RATE);
  if (at && await at.canDecode().catch(() => false)) {
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const fade = Math.min(0.015, len / 4);
    gain.gain.setValueAtTime(0, 0);
    gain.gain.linearRampToValueAtTime(1, fade);
    gain.gain.setValueAtTime(1, len - fade);
    gain.gain.linearRampToValueAtTime(0, len);
    const sink = new MB.AudioBufferSink(at);
    for await (const { buffer, timestamp } of sink.buffers(from, from + len)) {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      const off = timestamp - from;
      if (off < 0) src.start(0, -off);
      else src.start(off);
    }
  }
  return ctx.startRendering();
}

/** Kam psát výsledek: soubor v úložišti prohlížeče (nezabírá paměť, i dlouhý sestřih), jinak do paměti. */
async function openTarget() {
  try {
    if (!navigator.storage?.getDirectory) throw new Error('bez OPFS');
    const root = await navigator.storage.getDirectory();
    const fh = await root.getFileHandle('1se-sestrih.mp4', { create: true });
    if (!fh.createWritable) throw new Error('bez createWritable');
    const writable = await fh.createWritable();
    return { target: new MB.StreamTarget(writable, { chunked: true }), fastStart: false, result: () => fh.getFile() };
  } catch {
    const target = new MB.BufferTarget();
    return { target, fastStart: 'in-memory', result: () => new Blob([target.buffer], { type: 'video/mp4' }) };
  }
}

/**
 * Sestřih vteřin do jednoho videa.
 *  clips: [{ url, duration, label: ['3. 12. 2026', '2 roky'] }] v pořadí, jak jdou za sebou
 *  width × height: rozměr výstupu; audio: se zvukem; maxLength: každá vteřina nejvýš tolik sekund (null = celá)
 *  onProgress({ done, total, clip, clips }) – done/total v snímcích
 * Vrací Blob / File (MP4).
 */
export async function compile(clips, { width, height, audio = true, maxLength = null, onProgress = null, signal = null } = {}) {
  if (!clips.length) throw new Error('Žádné vteřiny k sestřihu');
  const codecs = await pickCodecs(width, height);
  const useAudio = audio && !!codecs.audio;
  const { target, fastStart, result } = await openTarget();
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart }), target });
  const canvas = newCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const bg = newCanvas(Math.max(8, Math.round(width / 12)), Math.max(8, Math.round(height / 12)));
  const vsrc = new MB.CanvasSource(canvas, { codec: codecs.video, quality: MB.QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(vsrc, { frameRate: FPS });
  const asrc = useAudio ? new MB.AudioBufferSource({ codec: codecs.audio, quality: MB.QUALITY_HIGH }) : null;
  if (asrc) output.addAudioTrack(asrc);
  await output.start();

  const lens = clips.map((c) => Math.max(1, Math.round(Math.min(c.duration || 1, maxLength || Infinity) * FPS)));
  const total = lens.reduce((a, b) => a + b, 0);
  // stahování dopředu (až 4 vteřiny), ať kodér nečeká na síť
  const pending = new Map();
  const get = (i) => {
    if (i < clips.length && !pending.has(i)) pending.set(i, fetchClip(clips[i].url, { signal }).catch((e) => e));
    return pending.get(i);
  };
  let frame = 0;
  try {
    for (let i = 0; i < clips.length; i++) {
      for (let k = 0; k < 4; k++) get(i + k);
      const blob = await get(i);
      pending.delete(i);
      if (signal?.aborted) throw abortError();
      if (blob instanceof Error) throw blob;
      const n = lens[i];
      const input = openInput(blob);
      try {
        const vt = await input.getPrimaryVideoTrack();
        const at = useAudio ? await input.getPrimaryAudioTrack().catch(() => null) : null;
        const from = Math.max(0, await input.getFirstTimestamp());
        const sink = new MB.CanvasSink(vt, { poolSize: 2 });
        const times = Array.from({ length: n }, (_, k) => from + k / FPS);
        let k = 0;
        let last = null;
        for await (const wc of sink.canvasesAtTimestamps(times)) {
          if (signal?.aborted) throw abortError();
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, width, height);
          const src = wc?.canvas || last;
          if (src) drawFrame(ctx, src, width, height, bg);
          if (wc) last = wc.canvas;
          drawLabel(ctx, clips[i].label || [], width, height);
          await vsrc.add((frame + k) / FPS, 1 / FPS);
          k++;
          if (k % 6 === 0) onProgress?.({ done: frame + k, total, clip: i + 1, clips: clips.length });
        }
        for (; k < n; k++) await vsrc.add((frame + k) / FPS, 1 / FPS);  // kratší video: držet poslední snímek
        if (asrc) await asrc.add(await clipAudio(at, from, n / FPS));
      } finally {
        input.dispose();
      }
      frame += n;
      onProgress?.({ done: frame, total, clip: i + 1, clips: clips.length });
    }
    vsrc.close();
    asrc?.close();
    await output.finalize();
  } catch (e) {
    for (const p of pending.values()) p.catch(() => {});
    try { await output.cancel(); } catch { /* nic */ }
    throw e;
  }
  return result();
}
