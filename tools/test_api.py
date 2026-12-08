#!/usr/bin/env python3
"""Integrační testy API proti lokální testovací instanci (Docker, samostatná databáze a složka s videi).

  tools/dev.sh test        (smaže testovací databázi a pustí tyto testy i prohlížečové)

Videa jsou malé ukázky z tools/fixtures (server kontroluje jen, že jde o MP4; stříhá prohlížeč).
"""
import base64
import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request
import uuid
from http.cookiejar import CookieJar
from zoneinfo import ZoneInfo

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8801"
FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
VIDEO = open(os.path.join(FIX, "phone-rotated.mp4"), "rb").read()
VIDEO2 = open(os.path.join(FIX, "portrait.mp4"), "rb").read()
JPEG = open(os.path.join(FIX, "photo.jpg"), "rb").read()


class Client:
    def __init__(self):
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def raw(self, method, path, data=None, headers=None):
        p, _, q = path.partition("?")
        req = urllib.request.Request(f"{BASE}/server/index.php?r={p}" + (f"&{q}" if q else ""), data=data, method=method, headers=headers or {})
        try:
            with self.opener.open(req) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        st, _, raw = self.raw(method, path, data, {"content-type": "application/json"} if data is not None else {})
        try:
            return st, json.loads(raw or b"null")
        except ValueError:
            return st, raw.decode(errors="replace")

    def ok(self, method, path, body=None):
        st, r = self.call(method, path, body)
        assert st == 200, (method, path, st, r)
        return r

    def upload(self, fields, files):
        """multipart/form-data: fields = {jméno: hodnota}, files = {jméno: (soubor, bajty, typ)}"""
        b = uuid.uuid4().hex
        parts = []
        for k, v in fields.items():
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
        for k, (name, data, ctype) in files.items():
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{name}"\r\nContent-Type: {ctype}\r\n\r\n'.encode() + data + b"\r\n")
        body = b"".join(parts) + f"--{b}--\r\n".encode()
        st, _, raw = self.raw("POST", "/api/clips", body, {"content-type": f"multipart/form-data; boundary={b}"})
        try:
            return st, json.loads(raw or b"null")
        except ValueError:
            return st, raw.decode(errors="replace")

    def login(self, password="test"):
        st, r = self.call("POST", "/api/login", {"password": password})
        for c in self.jar:  # cookie je Secure; prohlížeč ji na localhostu posílá, urllib ne
            c.secure = False
        return st, r


passed = 0


def check(name, cond, info=None):
    global passed
    if not cond:
        print(f"FAIL: {name}  {info if info is not None else ''}")
        sys.exit(1)
    passed += 1


def clip(c, project, day, video=VIDEO, thumb=True, **extra):
    fields = {"project_id": project, "day": day, "duration": "1.0", "width": "360", "height": "640", **extra}
    files = {"video": ("vterina.mp4", video, "video/mp4")}
    if thumb:
        files["thumb"] = ("nahled.jpg", JPEG, "image/jpeg")
    return c.upload(fields, files)


A = Client()

# ------------------------------------------------------------------ přihlášení
check("bez přihlášení 401", A.call("GET", "/api/bootstrap")[0] == 401)
check("video bez přihlášení 401", A.raw("GET", "/api/clips/1/video")[0] == 401)
check("špatné heslo 401", A.login("spatne")[0] == 401)
check("přihlášení", A.login()[0] == 200)
boot = A.ok("GET", "/api/bootstrap")
TODAY = boot["today"]
check("bootstrap: dnešek podle Prahy", TODAY == dt.datetime.now(ZoneInfo("Europe/Prague")).strftime("%Y-%m-%d"), TODAY)
check("bootstrap: zatím žádné projekty", boot["projects"] == [])
check("bootstrap: připomínka ve 20", boot["reminder"] == {"enabled": True, "hour": 20}, boot["reminder"])
check("bootstrap: klíč VAPID", len(boot["push"]["key"]) == 87, boot["push"])
day = lambda n: (dt.date.fromisoformat(TODAY) + dt.timedelta(days=n)).isoformat()

# ------------------------------------------------------------------ projekty
check("projekt bez názvu 400", A.call("POST", "/api/projects", {"name": "  "})[0] == 400)
check("projekt se špatným formátem 400", A.call("POST", "/api/projects", {"name": "X", "orientation": "sikmo"})[0] == 400)
check("projekt se špatnou barvou 400", A.call("POST", "/api/projects", {"name": "X", "color": "red"})[0] == 400)
an = A.ok("POST", "/api/projects", {"name": " Anička ", "color": "#C2185B", "birth_date": "2023-05-10"})["project"]
check("projekt Anička", an["name"] == "Anička" and an["color"] == "#c2185b" and an["orientation"] == "landscape" and an["birth_date"] == "2023-05-10", an)
ba = A.ok("POST", "/api/projects", {"name": "Bára", "orientation": "portrait", "source_id": "1se:42"})["project"]
check("projekt z 1SE si pamatuje původ", ba["source_id"] == "1se:42", ba)
check("projekt Bára na výšku", ba["orientation"] == "portrait" and ba["sort_order"] > an["sort_order"], ba)
ba = A.ok("PUT", f"/api/projects/{ba['id']}", {"color": "#7b4fd6", "birth_date": None})["project"]
check("úprava projektu", ba["color"] == "#7b4fd6" and ba["name"] == "Bára", ba)
check("úprava neexistujícího 404", A.call("PUT", "/api/projects/9999", {"name": "x"})[0] == 404)
A.ok("POST", "/api/projects/order", {"ids": [ba["id"], an["id"]]})
check("pořadí projektů", [p["name"] for p in A.ok("GET", "/api/bootstrap")["projects"]] == ["Bára", "Anička"])
A.ok("POST", "/api/projects/order", {"ids": [an["id"], ba["id"]]})

# ------------------------------------------------------------------ nahrání vteřiny
P = str(an["id"])
st, r = A.upload({"project_id": P, "day": TODAY, "duration": "1", "width": "360", "height": "640"}, {})
check("bez videa 400", st == 400, (st, r))
st, r = clip(A, P, TODAY, video=JPEG)
check("obrázek místo videa 400", st == 400 and "MP4" in r["error"], (st, r))
st, r = clip(A, P, "2026-02-30")
check("neplatný den 400", st == 400, (st, r))
st, r = clip(A, "9999", TODAY)
check("neexistující projekt 404", st == 404, (st, r))
st, r = A.upload({"project_id": P, "day": TODAY, "duration": "0", "width": "360", "height": "640"}, {"video": ("v.mp4", VIDEO, "video/mp4")})
check("nulová délka 400", st == 400, (st, r))

st, r = clip(A, P, TODAY, note=" Na hřišti ", taken_at="2026-11-28T15:30:00.000Z")
check("nahrání vteřiny", st == 200, (st, r))
c1 = r["clip"]
check("vteřina: popis", c1["day"] == TODAY and c1["position"] == 0 and c1["duration"] == 1.0 and c1["width"] == 360 and c1["height"] == 640
      and c1["size"] == len(VIDEO) and c1["note"] == "Na hřišti" and c1["thumb"] and c1["source"] == "app" and c1["taken_at"] == "2026-11-28T15:30:00Z", c1)

# vydání souborů
st, h, body = A.raw("GET", f"/api/clips/{c1['id']}/video")
check("video celé", st == 200 and body == VIDEO and h.get("Content-Type") == "video/mp4" and h.get("Accept-Ranges") == "bytes", (st, h))
check("video se smí cachovat", "immutable" in h.get("Cache-Control", ""), h)
st, h, body = A.raw("GET", f"/api/clips/{c1['id']}/video", headers={"Range": "bytes=100-199"})
check("video po částech (Range)", st == 206 and body == VIDEO[100:200] and h.get("Content-Range") == f"bytes 100-199/{len(VIDEO)}", (st, h))
st, h, body = A.raw("GET", f"/api/clips/{c1['id']}/video", headers={"Range": "bytes=-50"})
check("video konec (Range -50)", st == 206 and body == VIDEO[-50:], (st, h))
st, h, body = A.raw("GET", f"/api/clips/{c1['id']}/video", headers={"Range": f"bytes={len(VIDEO) + 10}-"})
check("Range mimo soubor 416", st == 416, st)
st, h, body = A.raw("HEAD", f"/api/clips/{c1['id']}/video")
check("HEAD videa", st == 200 and body == b"" and int(h.get("Content-Length")) == len(VIDEO), (st, h))
st, h, body = A.raw("GET", f"/api/clips/{c1['id']}/thumb")
check("náhled", st == 200 and body == JPEG and h.get("Content-Type") == "image/jpeg", (st, h))
check("neexistující video 404", A.raw("GET", "/api/clips/9999/video")[0] == 404)

# druhá vteřina téhož dne, další dny
c2 = clip(A, P, TODAY, video=VIDEO2, thumb=False)[1]["clip"]
check("druhá vteřina dne: pořadí 1, bez náhledu", c2["position"] == 1 and not c2["thumb"], c2)
check("náhled chybí 404", A.raw("GET", f"/api/clips/{c2['id']}/thumb")[0] == 404)
c3 = clip(A, P, day(-1))[1]["clip"]
c4 = clip(A, P, day(-2))[1]["clip"]
c5 = clip(A, P, day(-5))[1]["clip"]
lst = A.ok("GET", f"/api/clips?project={P}")["clips"]
check("seznam podle dne a pořadí", [c["id"] for c in lst] == [c5["id"], c4["id"], c3["id"], c1["id"], c2["id"]], [c["id"] for c in lst])
lst = A.ok("GET", f"/api/clips?project={P}&from={day(-2)}&to={day(-1)}")["clips"]
check("seznam v rozmezí", [c["id"] for c in lst] == [c4["id"], c3["id"]], lst)
check("seznam se špatným datem 400", A.call("GET", f"/api/clips?project={P}&from=vcera")[0] == 400)
pr = {p["id"]: p for p in A.ok("GET", "/api/bootstrap")["projects"]}[an["id"]]
check("souhrn projektu", pr["clips"] == 5 and pr["days"] == 4 and pr["today"] == 2 and pr["streak"] == 3 and pr["first_day"] == day(-5)
      and pr["last_day"] == TODAY and pr["last_thumb"] == c1["id"] and pr["bytes"] == 4 * len(VIDEO) + len(VIDEO2), pr)
months = A.ok("GET", f"/api/projects/{P}/months")["months"]
check("měsíce", sum(m["clips"] for m in months) == 5 and months[-1]["month"] == TODAY[:7], months)

# ------------------------------------------------------------------ úpravy
c2 = A.ok("PUT", f"/api/clips/{c2['id']}", {"day": day(-3), "note": "  "})["clip"]
check("změna dne", c2["day"] == day(-3) and c2["position"] == 0 and c2["note"] is None, c2)
check("neplatný den při úpravě 400", A.call("PUT", f"/api/clips/{c2['id']}", {"day": "zitra"})[0] == 400)
c2 = A.ok("PUT", f"/api/clips/{c2['id']}", {"project_id": ba["id"]})["clip"]
check("přesun k jinému projektu", c2["project_id"] == ba["id"], c2)
check("přesun k neexistujícímu 404", A.call("PUT", f"/api/clips/{c2['id']}", {"project_id": 9999})[0] == 404)
c6 = clip(A, P, day(-1))[1]["clip"]
A.ok("POST", "/api/clips/order", {"ids": [c6["id"], c3["id"]]})
lst = A.ok("GET", f"/api/clips?project={P}&from={day(-1)}&to={day(-1)}")["clips"]
check("pořadí vteřin dne", [c["id"] for c in lst] == [c6["id"], c3["id"]], lst)

# nahrazení
st, r = clip(A, P, "2020-01-01", video=VIDEO2, replace=c3["id"])
check("nahrazení", st == 200 and r.get("replaced") == c3["id"], (st, r))
c7 = r["clip"]
check("nahrazení: den a pořadí původní", c7["day"] == day(-1) and c7["position"] == 1 and c7["size"] == len(VIDEO2), c7)
check("nahrazená je v koši", A.call("PUT", f"/api/clips/{c3['id']}", {"note": "x"})[0] == 404)

# smazání, koš, obnovení
A.ok("DELETE", f"/api/clips/{c4['id']}")
check("smazaná není v seznamu", c4["id"] not in [c["id"] for c in A.ok("GET", f"/api/clips?project={P}")["clips"]])
check("náhled smazané jde (koš)", A.raw("GET", f"/api/clips/{c4['id']}/thumb")[0] == 200)
tr = A.ok("GET", "/api/trash")
check("koš", {c["id"] for c in tr["clips"]} == {c3["id"], c4["id"]} and tr["clips"][0]["project"] == "Anička" and tr["days"] == 30, tr["clips"])
check("koš: místo", tr["storage"]["clips"] == 7 and tr["storage"]["trash_clips"] == 2, tr["storage"])
c4b = A.ok("POST", f"/api/clips/{c4['id']}/restore")["clip"]
check("obnovení", c4b["day"] == day(-2) and c4b["deleted_at"] is None, c4b)
check("natrvalo jen z koše", A.call("DELETE", f"/api/trash/clips/{c1['id']}")[0] == 404)
A.ok("DELETE", f"/api/trash/clips/{c3['id']}")
check("natrvalo smazaná: soubor pryč", A.raw("GET", f"/api/clips/{c3['id']}/video")[0] == 404)
check("natrvalo smazaná: ani v koši", c3["id"] not in [c["id"] for c in A.ok("GET", "/api/trash")["clips"]])

# import z 1SE se nezdvojí
st, r = clip(A, P, day(-30), source="1se", source_id="1se-abc")
check("import 1SE", st == 200 and r["clip"]["source"] == "1se" and r["clip"]["source_id"] == "1se-abc" and not r.get("duplicate"), r)
st, r2 = clip(A, P, day(-30), source="1se", source_id="1se-abc")
check("import 1SE podruhé = stejná vteřina", st == 200 and r2.get("duplicate") and r2["clip"]["id"] == r["clip"]["id"], r2)
st, r3 = clip(A, P, day(-30), video=VIDEO2, source="1se", source_id="1se-abc", replace=r["clip"]["id"])
check("vteřina z 1SE nahrazená vteřinou z původního videa", st == 200 and not r3.get("duplicate") and r3.get("replaced") == r["clip"]["id"]
      and r3["clip"]["source_id"] == "1se-abc" and r3["clip"]["day"] == day(-30), r3)
check("po nahrazení je k 1SE klíči jen nová", [c["id"] for c in A.ok("GET", f"/api/clips?project={P}&from={day(-30)}&to={day(-30)}")["clips"]] == [r3["clip"]["id"]])

# smazání projektu
A.ok("DELETE", f"/api/projects/{ba['id']}")
check("smazaný projekt není vidět", [p["name"] for p in A.ok("GET", "/api/bootstrap")["projects"]] == ["Anička"])
check("vteřiny smazaného projektu 404", A.call("GET", f"/api/clips?project={ba['id']}")[0] == 404)
check("smazaný projekt v koši", [p["name"] for p in A.ok("GET", "/api/trash")["projects"]] == ["Bára"])
A.ok("POST", f"/api/projects/{ba['id']}/restore")
check("obnovený projekt", len(A.ok("GET", "/api/bootstrap")["projects"]) == 2)

# ------------------------------------------------------------------ připomínka a plánovač
check("hodina mimo rozsah 400", A.call("PUT", "/api/reminder", {"hour": 3})[0] == 400)
check("hodina jako text 400", A.call("PUT", "/api/reminder", {"hour": "20"})[0] == 400)
r = A.ok("PUT", "/api/reminder", {"hour": 6})["reminder"]
check("nastavení připomínky", r == {"enabled": True, "hour": 6}, r)
check("plánovač bez tokenu 401", A.call("GET", "/api/cron")[0] == 401)
check("plánovač se špatným tokenem 401", A.call("GET", "/api/cron?token=x")[0] == 401)
check("neplatné zařízení 400", A.call("POST", "/api/push/subscribe", {"endpoint": "http://x"})[0] == 400)
# platné zařízení (klíč P-256), adresa push služby je nedostupná → chyba se jen zapíše
try:
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives import serialization
    pub = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    b64 = lambda x: base64.urlsafe_b64encode(x).rstrip(b"=").decode()
    r = A.ok("POST", "/api/push/subscribe", {"endpoint": "https://127.0.0.1:9/push/abc", "keys": {"p256dh": b64(pub), "auth": b64(os.urandom(16))}})
    check("přihlášení zařízení", r["devices"] == 1, r)
except ImportError:
    print("(bez knihovny cryptography – přihlášení zařízení se netestuje)")
hour = dt.datetime.now(ZoneInfo("Europe/Prague")).hour
# Báře dnes chybí vteřina (Anička ji má) → po 6. hodině připomínka jednou za den
st, r = A.call("GET", "/api/cron?token=dev-cron")
if hour >= 6:
    check("plánovač: připomínka", st == 200 and r["sent"] and r["missing"] == ["Bára"], r)
    check("plánovač: zařízení nedostupné, nespadne", all(x["code"] == 0 for x in r["results"]), r)
    st, r = A.call("GET", "/api/cron?token=dev-cron")
    check("plánovač: podruhé už ne", st == 200 and not r["sent"] and r["reason"] == "už posláno", r)
else:
    check("plánovač: ještě není čas", st == 200 and not r["sent"], r)
A.ok("PUT", "/api/reminder", {"enabled": False, "hour": 20})
check("odhlášení zařízení", A.ok("POST", "/api/push/unsubscribe", {"endpoint": "https://127.0.0.1:9/push/abc"})["devices"] == 0)

# ------------------------------------------------------------------ ochrana přihlášení
B = Client()
for i in range(10):
    B.login("spatne")
st, r = B.login("test")
check("po 10 chybách zámek i pro správné heslo (429)", st == 429, (st, r))
check("přihlášený klient funguje dál", A.call("GET", "/api/bootstrap")[0] == 200)

print(f"API: {passed} testů prošlo")
