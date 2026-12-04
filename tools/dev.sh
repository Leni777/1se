#!/usr/bin/env bash
# Lokální vývoj (Docker):
#   tools/dev.sh up        spustit appku (http://localhost:8800, heslo "test"), testovací instanci (8801) a plánovač
#   tools/dev.sh test      smazat testovací databázi a pustit testy API a prohlížečové (počítač i telefon)
#   tools/dev.sh reset     smazat lokální databázi appky a videa (začít načisto)
#   tools/dev.sh down      zastavit
set -euo pipefail
cd "$(dirname "$0")/.."
sql() { docker exec onese_db mysql -uonese -ponese -e "$1" 2>&1 | grep -v "Using a password" || true; }
clean() {  # čistá testovací databáze a složka s videi
  sql "DROP DATABASE IF EXISTS onese_test; CREATE DATABASE onese_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
  docker exec onese_web_test rm -rf /tmp/onese-test-data
}
case "${1:-}" in
  up)    mkdir -p web/data && chmod 777 web/data && docker compose up -d --build ;;  # videa zapisuje Apache (jiný uživatel)
  down)  docker compose down ;;
  reset) sql "DROP DATABASE IF EXISTS onese; CREATE DATABASE onese CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"; docker exec onese_web rm -rf /var/www/html/data/clips /var/www/html/data/thumbs ;;
  test)
    clean
    python3 tools/test_api.py http://localhost:8801
    [ -d tools/browser/node_modules ] || npm --prefix tools/browser install --no-audit --no-fund --silent
    # Chromium potřebuje systémové knihovny; když nejsou nainstalované (WSL), použijí se rozbalené
    for d in ~/.local/share/workouts-chromelibs/root/usr/lib/x86_64-linux-gnu /tmp/chromelibs/root/usr/lib/x86_64-linux-gnu; do
      [ -d "$d" ] && { export LD_LIBRARY_PATH="$d"; break; }
    done
    clean  # prohlížečové testy na čisté databázi
    node tools/browser/test_app.mjs http://localhost:8801 ;;
  *) sed -n '2,6p' "$0"; exit 1 ;;
esac
