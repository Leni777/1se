#!/usr/bin/env python3
"""Vytvoří produkční konfiguraci tools/out/env.prod.json (na hosting se nahraje jako server/env.json).

  python3 tools/make_env.py            zeptá se (Enter = ponechat / převzít)
  python3 tools/make_env.py --auto     bez ptaní: databáze a heslo do appky z Todo, ostatní náhodně

Přístup k databázi a heslo do appky umí převzít z Todo (stejná databáze d307882_master jako hubnutí, tabulky
onese_* se s ničím nepotkají; Todo má stejné heslo jako hubnutí). Nic tajného se nevypisuje. Tajný klíč přihlášení
a token plánovače se vygenerují náhodně; při dalším spuštění se zachovají.
"""
import getpass
import json
import os
import secrets
import subprocess
import sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out", "env.prod.json")
TODO = os.path.expanduser("~/moje/todo/tools/out/env.prod.json")


def ask(label, current=""):
    v = input(f"{label}{f' [{current}]' if current else ''}: ").strip()
    return v or current


def bcrypt(password):
    # přes PHP, aby hash přesně odpovídal password_verify() na hostingu
    return subprocess.run(["php", "-r", "echo password_hash(rtrim(fgets(STDIN), \"\\n\"), PASSWORD_DEFAULT);"],
                          input=password + "\n", capture_output=True, text=True, check=True).stdout.strip()


def main():
    auto = "--auto" in sys.argv
    env = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            env = json.load(f)
        print("Upravuji existující tools/out/env.prod.json" + ("" if auto else " (Enter = ponechat)."))
    todo = {}
    if os.path.exists(TODO):
        with open(TODO, encoding="utf-8") as f:
            todo = json.load(f)

    db = env.get("db", {})
    if not db.get("password") and todo.get("db") and (auto or ask("Převzít přístup k databázi z Todo? (a/n)", "a").lower().startswith("a")):
        db = dict(todo["db"])
        print(f"  převzato: {db['host']} / {db['name']}")
    if not auto:
        db["host"] = ask("Databáze – server (např. md354.wedos.net)", db.get("host", ""))
        db["port"] = int(ask("Databáze – port", str(db.get("port", 3306))))
        db["name"] = ask("Databáze – název", db.get("name", ""))
        db["user"] = ask("Databáze – uživatel", db.get("user", ""))
        pw = getpass.getpass("Databáze – heslo" + (" (Enter = ponechat)" if db.get("password") else "") + ": ")
        if pw:
            db["password"] = pw
    if not db.get("password"):
        sys.exit("Chybí přístup k databázi (spusť bez --auto).")
    env["db"] = db
    env.setdefault("timezone", "Europe/Prague")

    if not env.get("app_password_hash") and todo.get("app_password_hash") and (auto or ask("Heslo do appky stejné jako v Todo? (a/n)", "a").lower().startswith("a")):
        env["app_password_hash"] = todo["app_password_hash"]
        print("  heslo do appky převzato z Todo")
    elif not auto:
        app = getpass.getpass("Heslo do appky" + (" (Enter = ponechat)" if env.get("app_password_hash") else "") + ": ")
        if app:
            if getpass.getpass("Heslo do appky znovu: ") != app:
                sys.exit("Hesla se neshodují.")
            env["app_password_hash"] = bcrypt(app)
    if not env.get("app_password_hash"):
        sys.exit("Heslo do appky je povinné.")
    env.setdefault("session_secret", secrets.token_hex(32))
    env.setdefault("cron_token", secrets.token_urlsafe(24))
    env.setdefault("vapid_subject", "mailto:1se@makuderovi.cz")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd = os.open(OUT, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(env, f, ensure_ascii=False, indent=2)
    print(f"Uloženo do {OUT} (jen pro tebe, není v gitu).")


if __name__ == "__main__":
    main()
