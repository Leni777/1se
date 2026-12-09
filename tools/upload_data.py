#!/usr/bin/env python3
"""Přenos lokálních videí a náhledů na WEDOS (při prvním nasazení – data se přenášejí, nezadávají znovu).

  python3 tools/upload_data.py --dry-run    jen spočítá, co by se nahrálo
  python3 tools/upload_data.py              nahraje (co už na serveru je se stejnou velikostí, přeskočí)

Bere vteřiny z lokální databáze (Docker onese_db), které nejsou v koši, a jejich soubory z web/data/clips a
web/data/thumbs nahraje přes FTP do <remote_dir>/data/… (tools/deploy.json). Řádky v databázi na WEDOS přenáší SQL
pro phpMyAdmin (tools/out/1se-nasazeni.sql). Nahrává se víc souborů naráz; přerušení nevadí – spustit znovu.
"""
import argparse
import concurrent.futures as cf
import ftplib
import json
import os
import subprocess
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from deploy import CFG, ROOT, connect, ensure_dir  # noqa: E402

DATA = os.path.join(ROOT, 'web', 'data')


def local_files():
    """[(relativní cesta v data/, velikost)] – videa a náhledy vteřin mimo koš (i ne u smazaných projektů)."""
    q = ("SELECT c.file, c.thumb FROM onese_clips c JOIN onese_projects p ON p.id = c.project_id "
         "WHERE c.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY c.day")
    out = subprocess.run(['docker', 'exec', 'onese_db', 'mysql', '-uonese', '-ponese', '-N', '-B', 'onese', '-e', q],
                         capture_output=True, text=True, check=True).stdout
    files = []
    for line in out.splitlines():
        f, t = line.split('\t')
        files.append(f'clips/{f}')
        if t != 'NULL':
            files.append(f'thumbs/{t}')
    res = []
    for rel in files:
        full = os.path.join(DATA, rel)
        if not os.path.isfile(full):
            sys.exit(f'Chybí lokální soubor {rel}')
        res.append((rel, os.path.getsize(full)))
    return res


def remote_sizes(ftp, base, dirs):
    """{relativní cesta: velikost} souborů, které už na serveru jsou (výpis LIST po složkách)."""
    have = {}
    for d in sorted(dirs):
        lines = []
        try:
            ftp.retrlines(f'LIST {base}/{d}', lines.append)
        except ftplib.error_perm:
            continue  # složka ještě není
        for ln in lines:
            parts = ln.split(None, 8)
            if len(parts) == 9 and not ln.startswith('d'):
                have[f'{d}/{parts[8]}'] = int(parts[4])
    return have


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--jobs', type=int, default=4)
    a = ap.parse_args()

    files = local_files()
    with open(CFG, encoding='utf-8') as f:
        cfg = json.load(f)
    base = cfg['remote_dir'].rstrip('/') + '/data'
    dirs = {os.path.dirname(r) for r, _ in files}
    ftp = connect(cfg)
    have = remote_sizes(ftp, base, dirs)
    if not a.dry_run:
        known = set()
        for d in sorted(dirs):
            ensure_dir(ftp, f'{base}/{d}', known)
        try:
            ftp.size(f'{base}/.htaccess')
        except ftplib.error_perm:  # pojistka jako v appce: data/ nejsou z webu vidět (zakazuje je i app/.htaccess)
            from io import BytesIO
            ftp.storbinary(f'STOR {base}/.htaccess', BytesIO(b'Require all denied\n'))
    ftp.quit()

    todo = [(r, s) for r, s in files if have.get(r) != s]
    total = sum(s for _, s in todo)
    print(f'Souborů {len(files)}, na serveru už {len(files) - len(todo)}, nahraju {len(todo)} ({total / 1e9:.2f} GB)', flush=True)
    if a.dry_run or not todo:
        return

    local = threading.local()
    lock = threading.Lock()
    done = {'n': 0, 'b': 0}
    t0 = time.time()

    def put(item):
        rel, size = item
        for attempt in range(4):
            try:
                if not getattr(local, 'ftp', None):
                    local.ftp = connect(cfg)
                with open(os.path.join(DATA, rel), 'rb') as f:
                    local.ftp.storbinary(f'STOR {base}/{rel}', f)
                break
            except (ftplib.Error, OSError, EOFError) as e:
                try:
                    local.ftp.close()
                except Exception:  # noqa: BLE001
                    pass
                local.ftp = None
                if attempt == 3:
                    raise RuntimeError(f'{rel}: {e}') from e
                time.sleep(3 * (attempt + 1))
        with lock:
            done['n'] += 1
            done['b'] += size
            if done['n'] % 200 == 0 or done['n'] == len(todo):
                el = time.time() - t0
                rate = done['b'] / el if el else 0
                print(f"  {done['n']}/{len(todo)}  {done['b'] / 1e9:.2f}/{total / 1e9:.2f} GB  {rate / 1e6:.1f} MB/s, "
                      f"zbývá ~{(total - done['b']) / rate / 60 if rate else 0:.0f} min", flush=True)

    errors = []
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        for fut in cf.as_completed([ex.submit(put, it) for it in todo]):
            try:
                fut.result()
            except Exception as e:  # noqa: BLE001
                errors.append(str(e))
                print('  CHYBA', e, flush=True)

    # kontrola: všechno na serveru se stejnou velikostí
    ftp = connect(cfg)
    have = remote_sizes(ftp, base, dirs)
    ftp.quit()
    bad = [r for r, s in files if have.get(r) != s]
    print(f'Kontrola: na serveru {len(files) - len(bad)} z {len(files)} souborů se stejnou velikostí'
          + (f', nesedí {len(bad)} (spustit znovu)' if bad else ''))
    sys.exit(1 if bad or errors else 0)


if __name__ == '__main__':
    main()
