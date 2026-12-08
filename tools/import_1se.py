#!/usr/bin/env python3
"""Převod zálohy z 1SE (zip „Request your personal data“ z me.1se.co) do appky.

  python3 -I tools/import_1se.py ZIP [--url http://localhost:8800] [--birth "Martínek=2021-12-11"] [--jobs 8]

Co v zipu je (1SE, záloha z Androidu, schema 8):
  backups.json                 seznam záloh (snapshots) a údaje o vteřinách (začátek, délka, typ, text)
  files/snapshots/manifest-*   stav při záloze: projekty, vteřiny projektu (klíč, den)
  files/snippets/<klíč>/       video.mov = už vystřižená vteřina (~1 s), náhledy
  files/source-assets/         celá původní videa (16 GB) – nepotřebujeme

Bere se poslední dokončená úplná záloha = co je teď v 1SE. Každá vteřina se převede ffmpeg na stejný formát, jaký
dělá appka (MP4 H.264 + AAC, 30 snímků/s, otočení „zapečené“, delší strana max 1920 px, bez metadat – kdy bylo
video natočené, se neukládá), náhled JPEG max 480 px, a nahraje se přes API ke dni z 1SE (source = 1se,
source_id = klíč 1SE). Projekty se založí podle 1SE (source_id = 1se:<id>). Spustit znovu jde kdykoli – co už
v appce je, se přeskočí. Nakonec se porovná, že v appce jsou všechny vteřiny ze zálohy, každá ke správnému dni.
"""
import argparse
import concurrent.futures as cf
import getpass
import http.cookiejar
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
import zipfile

COLORS = ['#c2185b', '#7b4fd6', '#1f6fd1', '#00897b', '#2e7d32', '#e08600']  # jako web/project.js


class Api:
    def __init__(self, base):
        self.base = base.rstrip('/')
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def raw(self, method, path, data=None, headers=None):
        p, _, q = path.partition('?')
        url = f'{self.base}/server/index.php?r={p}' + (f'&{q}' if q else '')
        for attempt in range(5):
            req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
            try:
                with self.opener.open(req, timeout=120) as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                if e.code in (502, 503, 504) and attempt < 4:
                    time.sleep(2 + attempt * 3)
                    continue
                return e.code, e.read()
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == 4:
                    raise
                time.sleep(2 + attempt * 3)

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        st, raw = self.raw(method, path, data, {'content-type': 'application/json'} if data is not None else {})
        try:
            out = json.loads(raw or b'null')
        except ValueError:
            out = raw.decode(errors='replace')[:300]
        if st != 200:
            raise RuntimeError(f'{method} {path}: {st} {out}')
        return out

    def login(self, password):
        self.call('POST', '/api/login', {'password': password})
        if self.base.startswith('http://'):
            for c in self.jar:  # cookie je Secure; na localhostu ji urllib jinak neposílá
                c.secure = False

    def upload(self, fields, files):
        b = uuid.uuid4().hex
        parts = [f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items()]
        for k, (name, data, ctype) in files.items():
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b'\r\n')
        body = b''.join(parts) + f'--{b}--\r\n'.encode()
        st, raw = self.raw('POST', '/api/clips', body, {'content-type': f'multipart/form-data; boundary={b}'})
        if st != 200:
            raise RuntimeError(f'nahrání: {st} {raw[:300]!r}')
        return json.loads(raw)


# ---------- záloha ----------

class Backup:
    def __init__(self, path):
        self.zip = zipfile.ZipFile(path)
        self.lock = threading.Lock()
        names = self.zip.namelist()
        roots = {n.split('/')[0] for n in names}
        if len(roots) != 1:
            raise SystemExit('Neznámý zip: čekám jednu složku 1SE-…')
        self.root = roots.pop()
        self.names = set(names)
        backups = self.json('backups.json')
        snaps = [s for s in backups['snapshots'] if s.get('status') == 'finalized' and not s.get('partial_backup')]
        if not snaps:
            raise SystemExit('V záloze není žádná dokončená úplná záloha')
        self.snapshot = max(snaps, key=lambda s: s['created_at'])
        self.manifest = self.json(self.snapshot['manifest_file'])
        if self.manifest.get('partial'):
            raise SystemExit('Poslední záloha je jen částečná')
        # údaje o vteřině (začátek, délka, typ, text) – u každé platí nejnovější verze
        self.meta = {}
        for s in sorted(backups['snippets'], key=lambda s: s.get('updated_at') or ''):
            self.meta[s['video_uid']] = s

    def json(self, rel):
        return json.loads(self.zip.read(f'{self.root}/{rel}'))

    def read(self, rel):
        with self.lock:  # zipfile z víc vláken naráz neumí
            return self.zip.read(f'{self.root}/{rel}')

    def projects(self):
        """[(projekt z 1SE, [vteřiny seřazené podle dne])]"""
        out = []
        for p in self.manifest['projects']:
            snippets = sorted(self.manifest['snippets'].get(str(p['id']), []), key=lambda s: (s['date'], s['key']))
            out.append((p, snippets))
        return out

    def video_path(self, key):
        m = self.meta.get(key)
        rel = (m or {}).get('raw_video_file') or f'files/snippets/{key}/video.mov'
        if f'{self.root}/{rel}' not in self.names:
            raise RuntimeError(f'v zipu chybí video vteřiny {key}')
        return rel


# ---------- převod ----------

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(f'{cmd[0]}: {r.stderr.strip()[-400:]}')
    return r.stdout


def probe(path):
    info = json.loads(run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,duration',
                           '-of', 'json', path]))
    v = [s for s in info['streams'] if s['codec_type'] == 'video']
    if not v:
        raise RuntimeError('chybí obraz')
    return {'duration': float(info['format']['duration']), 'width': v[0]['width'], 'height': v[0]['height'],
            'video': v[0]['codec_name'], 'video_duration': float(v[0].get('duration') or info['format']['duration']),
            'audio': [s['codec_name'] for s in info['streams'] if s['codec_type'] == 'audio']}


SCALE = "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
ENCODE = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-profile:v', 'high']
AUDIO = ['-af', 'apad', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000']


def convert(src, dst, thumb, duration, audio=True, still=False, start=0.0):
    """Vteřina z 1SE → MP4 jako z appky (otočení podle telefonu ffmpeg „zapeče“ sám) + náhled.

    Obraz i zvuk se doplní na celou délku vteřiny: některé vteřiny z 1SE mají obraz kratší než zvuk (např. 0,23 s
    obrazu a 1 s zvuku) – 1SE pak drží poslední snímek, tady taky (tpad), a chybějící konec zvuku je ticho (apad).

    still: video má jen jeden snímek (občas u 1SE; ffmpeg 4.4 na tom s fps/tpad spadne) → první snímek jako stojící
    obraz na celou délku, zvuk z původní vteřiny.
    start: odkud v src vystřihnout (u původního celého videa místo, které vybrala v 1SE)."""
    ss = ['-ss', f'{start:.3f}'] if start > 0 else []
    if still:
        frame = os.path.join(os.path.dirname(dst), 'frame.png')
        run(['ffmpeg', '-nostdin', '-v', 'error', '-y', *ss, '-i', src, '-frames:v', '1', frame])
        cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-i', frame, *ss, '-i', src,
               '-t', f'{duration:.3f}', '-map', '0:v:0', '-map_metadata', '-1', '-vf', f'{SCALE},format=yuv420p']
        cmd += ENCODE + (['-map', '1:a:0'] + AUDIO if audio else [])
    else:
        cmd = ['ffmpeg', '-nostdin', '-v', 'error', '-y', *ss, '-i', src, '-t', f'{duration:.3f}',
               '-map', '0:v:0', '-map_metadata', '-1', '-map_chapters', '-1',
               '-vf', f'{SCALE},fps=30,format=yuv420p,tpad=stop_mode=clone:stop_duration=10']
        cmd += ENCODE + (['-map', '0:a:0'] + AUDIO if audio else [])
    run(cmd + ['-movflags', '+faststart', '-threads', '3', dst])
    info = probe(dst)
    vf = "scale=w='min(480,iw)':h='min(480,ih)':force_original_aspect_ratio=decrease"
    for at in (min(0.4, info['duration'] / 2), 0):  # jako náhled v appce; když tam snímek není, první
        run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-ss', f'{at:.3f}', '-i', dst, '-frames:v', '1', '-vf', vf, '-q:v', '4', thumb])
        if os.path.exists(thumb) and os.path.getsize(thumb) > 0:
            break
    else:
        raise RuntimeError('nejde udělat náhled')
    return info


def import_one(bk, api, work, pid, s, original=None, replace=None):
    """Jedna vteřina z 1SE do appky. original = celé původní video (vteřina se vystřihne znovu od místa, které bylo
    vybrané v 1SE – když je ta z 1SE poškozená), replace = id vteřiny v appce, kterou nahradí."""
    key = s['key']
    meta = bk.meta.get(key, {})
    d = tempfile.mkdtemp(dir=work)
    try:
        start = 0.0
        if original:
            src = original
            start = float(meta.get('start_time') or 0)
        else:
            src = os.path.join(d, 'in.mov')
            with open(src, 'wb') as f:
                f.write(bk.read(bk.video_path(key)))
        raw = probe(src)
        if start >= raw['duration']:
            raise RuntimeError(f'původní video má jen {raw["duration"]:.1f} s, vteřina z 1SE začíná v {start:.1f} s')
        dur = float(meta.get('duration') or 1.0)
        dur = max(0.2, min(dur, raw['duration'] - start, 10.0))
        dst, thumb = os.path.join(d, 'out.mp4'), os.path.join(d, 'thumb.jpg')
        still = raw['video_duration'] < 0.1
        try:
            info = convert(src, dst, thumb, dur, bool(raw['audio']), still, start)
        except RuntimeError:
            if still:
                raise
            info = convert(src, dst, thumb, dur, bool(raw['audio']), True, start)  # obraz nejde převést → aspoň první snímek
        if info['video'] != 'h264' or abs(info['duration'] - dur) > 0.1 or info['video_duration'] < dur - 0.1:
            raise RuntimeError(f'převod nesedí: {info} (čekáno {dur:.2f} s)')
        fields = {'project_id': pid, 'day': s['date'], 'duration': f"{info['duration']:.3f}", 'width': info['width'],
                  'height': info['height'], 'source': '1se', 'source_id': key}
        note = (meta.get('diary_text') or '').strip()
        if note:
            fields['note'] = note
        with open(dst, 'rb') as f:
            video = f.read()
        with open(thumb, 'rb') as f:
            jpg = f.read()
        if replace:
            fields['replace'] = replace
        r = api.upload(fields, {'video': ('clip.mp4', video, 'video/mp4'), 'thumb': ('thumb.jpg', jpg, 'image/jpeg')})
        return r['clip'], len(video)
    finally:
        shutil.rmtree(d, ignore_errors=True)


# ---------- hlavní běh ----------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('zip')
    ap.add_argument('--url', default='http://localhost:8800')
    ap.add_argument('--birth', action='append', default=[], help='"Jméno=RRRR-MM-DD" – datum narození pro nový projekt')
    ap.add_argument('--jobs', type=int, default=max(1, min(8, (os.cpu_count() or 2) // 3)))
    ap.add_argument('--limit', type=int, default=0, help='jen prvních N vteřin z každého projektu (zkouška)')
    ap.add_argument('--original', action='append', default=[], metavar='"Jméno:RRRR-MM-DD=video"',
                    help='vteřinu toho dne znovu vystřihnout z původního celého videa (stejné místo jako v 1SE) a nahradit')
    ap.add_argument('--dry-run', action='store_true', help='jen vypsat, co by se dělalo')
    a = ap.parse_args()

    originals = {}
    for o in a.original:
        m = re.fullmatch(r'(.+):(\d{4}-\d{2}-\d{2})=(.+)', o)
        if not m or not os.path.isfile(m.group(3)):
            raise SystemExit(f'--original: čekám "Jméno:RRRR-MM-DD=cesta k videu", ne {o!r} (nebo soubor neexistuje)')
        originals[(m.group(1).strip(), m.group(2))] = m.group(3)

    births = {}
    for b in a.birth:
        name, _, day = b.partition('=')
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
            raise SystemExit(f'--birth: čekám "Jméno=RRRR-MM-DD", ne {b!r}')
        births[name.strip()] = day

    bk = Backup(a.zip)
    projects = bk.projects()
    print(f"Záloha z 1SE: {bk.snapshot['created_at']} ({bk.snapshot.get('platform')}), "
          + ', '.join(f"{p['title']} {len(sn)} vteřin ({sn[0]['date']} – {sn[-1]['date']})" for p, sn in projects if sn))

    api = Api(a.url)
    local = re.match(r'https?://(localhost|127\.0\.0\.1)[:/]', a.url + '/')
    password = os.environ.get('ONESE_PASSWORD') or ('test' if local else getpass.getpass('Heslo do appky: '))
    api.login(password)

    boot = api.call('GET', '/api/bootstrap')
    have = {p.get('source_id'): p for p in boot['projects'] if p.get('source_id')}
    used = {p['color'] for p in boot['projects']}
    plan = []
    for p, snippets in projects:
        sid = f"1se:{p['id']}"
        if a.limit:
            snippets = snippets[:a.limit]
        if sid in have:
            proj = have[sid]
        elif a.dry_run:
            proj = {'id': 0, 'name': p['title']}
        else:
            color = next((c for c in COLORS if c not in used), COLORS[0])
            used.add(color)
            proj = api.call('POST', '/api/projects', {'name': p['title'], 'color': color, 'source_id': sid,
                                                      'birth_date': births.get(p['title'])})['project']
            print(f"Založen projekt {proj['name']}" + (f" (narozen {proj['birth_date']})" if proj.get('birth_date') else ''))
        done = {}
        if proj['id']:
            done = {c['source_id']: c['id'] for c in api.call('GET', f"/api/clips?project={proj['id']}")['clips'] if c['source'] == '1se'}
        todo = []
        for s in snippets:
            orig = originals.pop((p['title'], s['date']), None)
            if orig or s['key'] not in done:
                todo.append((s, orig, done.get(s['key']) if orig else None))
        print(f"{proj['name']}: v appce už {len(done)}, převedu {len(todo)}"
              + ''.join(f"\n  {s['date']} znovu z původního videa {os.path.basename(o)}" for s, o, _ in todo if o))
        plan.append((p, proj, snippets, todo))
    if originals:
        raise SystemExit('--original: v záloze není vteřina pro ' + ', '.join(f'{n} {d}' for n, d in originals))
    if a.dry_run:
        return

    total = sum(len(t) for *_, t in plan)
    work = tempfile.mkdtemp(prefix='1se-import-')
    errors, n, size, t0 = [], 0, 0, time.time()
    try:
        with cf.ThreadPoolExecutor(a.jobs) as ex:
            futs = {ex.submit(import_one, bk, api, work, proj['id'], s, orig, rid): (proj['name'], s) for _, proj, _, todo in plan for s, orig, rid in todo}
            for f in cf.as_completed(futs):
                name, s = futs[f]
                n += 1
                try:
                    _, sz = f.result()
                    size += sz
                except Exception as e:  # noqa: BLE001 – chyba jedné vteřiny nezastaví ostatní
                    errors.append((name, s['date'], s['key'], str(e)))
                    print(f"  CHYBA {name} {s['date']} ({s['key']}): {e}", flush=True)
                if n % 50 == 0 or n == total:
                    el = time.time() - t0
                    print(f"  {n}/{total}  {size / 1e6:.0f} MB  {el / 60:.1f} min, zbývá ~{el / n * (total - n) / 60:.0f} min", flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)

    # kontrola: v appce je každá vteřina ze zálohy, ke správnému dni, právě jednou
    ok = True
    for p, proj, snippets, _ in plan:
        clips = [c for c in api.call('GET', f"/api/clips?project={proj['id']}")['clips'] if c['source'] == '1se']
        got = {}
        for c in clips:
            got.setdefault(c['source_id'], []).append(c['day'])
        missing = [s for s in snippets if s['key'] not in got]
        wrong = [s for s in snippets if s['key'] in got and got[s['key']] != [s['date']]]
        extra = set(got) - {s['key'] for s in snippets}
        no_thumb = sum(1 for c in clips if not c['thumb'])
        print(f"Kontrola {proj['name']}: ze zálohy {len(snippets)}, v appce {len(clips)}, chybí {len(missing)}, "
              f"jiný den {len(wrong)}, navíc {len(extra)}, bez náhledu {no_thumb}")
        ok = ok and not missing and not wrong and not no_thumb
    if errors:
        print(f'{len(errors)} vteřin se nepovedlo (spustit znovu – hotové se přeskočí).')
    sys.exit(0 if ok and not errors else 1)


if __name__ == '__main__':
    main()
