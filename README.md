# 1se – vteřina videa každý den

Každý den jedna vteřina videa pro každé dítě (projekt) a z nich kdykoli sestřih – za měsíc, za rok nebo za celou dobu.
Funguje v prohlížeči na telefonu i počítači (dá se nainstalovat jako aplikace), vzhled stejný jako Hubnutí, Todo
a Jídelníček.

Bude na **https://app.makuderovi.cz/1se/**. Tabulky v databázi mají předponu **`onese_`**.

| Složka | Co v ní je |
|---|---|
| `web/` | **celý obsah se nahrává na hosting** (kromě `data/`): appka (HTML, JS, CSS, service worker) + `server/` (PHP API, `schema.sql`) |
| `web/ext/` | knihovna [Mediabunny](https://mediabunny.dev) 1.66.5 (MPL-2.0) na práci s videem v prohlížeči + doplněk na AAC zvuk |
| `web/data/` | jen lokálně: videa a náhledy vteřin (není v gitu; na hostingu má appka vlastní `data/`, z webu nepřístupnou) |
| `tools/` | lokální vývoj, testy, ukázková videa (`fixtures/`), konfigurace a nahrání na WEDOS |
| `tools/browser/` | prohlížečové testy (Playwright) |
| `docker-compose.yml`, `docker/`, `db/` | lokální vývoj (PHP + MySQL jako na WEDOS) |

## Jak appka funguje

- **Přihlášení** jen heslem (skryté jméno `leni` pro správce hesel v prohlížeči).
- **Projekty** – jeden pro každé dítě: jméno, barva, volitelně datum narození (pak umí sestřih ukázat věk: „2 roky
  a 3 měsíce“ a nabídnout období od jedněch narozenin do druhých). Na přehledu je u každého poslední vteřina, kolik
  jich je, kolik dní v řadě a jestli už je dnešní.
- **Přidání vteřiny** (*Dnešní vteřina*, *Přidat vteřinu*, nebo klepnutí na prázdný den v kalendáři): výběr videa
  z telefonu (nebo natočení, nebo fotka). V editoru je náhled, pás snímků s rámečkem vybrané vteřiny (táhnout prstem,
  posuvník, jemně po 0,1 s), délka 1 / 2 / 3 s, den a popisek. Vybrat jde i víc videí najednou – editor je projde
  jedno po druhém.
- **Výběr souborů** (Lenka 11. 12. 2026: při přidávání ke staršímu dni nepoznala, co je z kterého dne): výběr
  v telefonu je systémový, appka mu nemůže přidat data ani ho filtrovat podle dne. Proto volba **Vybírat jen videa**
  (u tlačítka Přidat vteřinu i v Nastavení, pamatuje si ji telefon) a při víc vybraných souborech **přehled seřazený
  podle dne natočení** s náhledy, časem a délkou; soubory z dne, ke kterému se přidává, jsou nahoře, označené a vybrané.
  Volba **Vybírat ze složky po dnech (jako v 1SE)**: telefon se zeptá na složku (Fotoaparát / Camera,
  `<input webkitdirectory>`, Chrome na Androidu novější verze) a appka ukáže všechna videa ze složky po dnech s datem
  (z názvu souboru `VID_RRRRMMDD_HHMMSS`, jinak datum souboru), den z kalendáře nahoře; dny a náhledy se kreslí
  postupně (2000 souborů pod 1 s). Skryté (`.thumbnails`, `.trashed-…`) a jiné soubory se vynechají. Nic se
  nenahrává – jen vystřižená vteřina.
  V editoru je pod náhledem, kdy bylo video natočené (jiný den než den vteřiny oranžově). Datum natočení se bere
  z videa (`creationTime`), z EXIF fotky, z názvu souboru (`VID_20251220_175440`) nebo z data souboru – jen jako pomoc
  při výběru, nikam se neukládá a v sestřihu je vždy den z kalendáře.
- **Den vteřiny = kdy ji přidávám, ne kdy bylo video natočené** (Lenka 8. 12. 2026: občas jeden den zapomene natočit
  a jindy natočí dvě – každé má patřit k jinému dni). Výchozí je dnes; když už dnes dítě vteřinu má, nabídne se poslední
  den, kterému chybí (nejvýš 60 dní zpět; při víc videích najednou se počítají i právě uložená). Nad polem s datem je
  rychlá volba: Dnes („už má“) a poslední tři dny bez vteřiny. Při klepnutí na den v kalendáři nebo při nahrazení je den
  daný. Kdy bylo video natočené, se ukazuje jen při výběru (viz níž) – v kalendáři, v přehrávání i v sestřihu je vždy
  den, ke kterému vteřinu přidám (jako v 1SE).
- **Stříhání běží v telefonu** (WebCodecs, knihovna Mediabunny): vybraný úsek se převede na MP4 (H.264 + AAC, delší
  strana max 1920 px, 30 snímků/s, otočení telefonu „zapečené“ do obrazu) a na server jde jen ta vteřina (obvykle
  0,2–2 MB) s náhledem. Celé původní video se nikam nenahrává.
- **Kalendář** měsíce s náhledy, víc vteřin v jeden den (číslo v rohu), přechod mezi měsíci a výběr měsíce/roku.
  Klepnutí na vteřinu: přehrání, popisek (když chybí, tlačítko *Přidat popisek*), věk, předchozí/další, *Upravit*
  (popisek, den), *Nahradit* jiným videem,
  přidat další vteřinu k tomu dni, přesunout k jinému projektu, stáhnout, smazat (s *Vrátit*).
  *Přehrát měsíc* pustí vteřiny měsíce jednu za druhou (bez skládání).
- **Sestřih**: období (tento měsíc, minulý měsíc, letos, loni, **od jedněch narozenin do druhých** – např. 11. 12. 2025
  – 11. 12. 2026, oba dny včetně, všechny roky od narození, kdy jsou vteřiny –, celé, vlastní od–do), formát (**automaticky** podle
  toho, jak je natočená většina vteřin, jako v 1SE; jde přepnout na šířku / na výšku / čtverec), kvalita (Full HD / 720p),
  co je ve videu (každé jde zapnout / vypnout: datum, věk, jméno, **popisky** – popisek vteřiny pod datem, dlouhý
  se zalomí, nejvýš 3 řádky), se zvukem nebo bez, případně jen jedna vteřina na den. Video se skládá přímo v telefonu
  (rok vteřin trvá pár minut; obrazovka zůstane zapnutá), pak **Sdílet** (WhatsApp…) nebo **Stáhnout**.
  Vteřiny jiného poměru stran (na výšku v sestřihu na šířku) jsou celé na rozmazaném pozadí; zvuk se na střizích
  krátce roztmívá, ať necvaká. Stažené vteřiny si telefon pamatuje, takže další sestřih je stahuje znovu jen nové.
- **Připomínka** (Web Push, *Nastavení*): v nastavenou hodinu (výchozí 20:00) přijde upozornění, když některému dítěti
  chybí dnešní vteřina. Zapíná se na každém zařízení zvlášť.
- **Koš**: smazané vteřiny a projekty jdou 30 dní obnovit, pak se smažou i se soubory.
- **Místo**: v *Nastavení* je vidět, kolik vteřin a MB je na serveru a kolik vteřin si pamatuje zařízení.

Prohlížeč: aktuální Chrome (Android i počítač), Edge; Safari 16.4+. Kde prohlížeč neumí AAC, použije se doplněk
(WebAssembly), kde neumí H.264, VP9/AV1.

## Lokální vývoj (Docker)

```bash
tools/dev.sh up      # appka http://localhost:8800 (heslo "test"), testovací instance :8801, plánovač
tools/dev.sh test    # testy API (73) a prohlížečové (počítač i telefon, opravdu stříhá a skládá video)
tools/dev.sh reset   # smazat lokální databázi a videa
tools/dev.sh down
```
- Lokální konfigurace je `web/server/env.json` (heslo „test“, token plánovače `dev-cron`). Porty 8800/8801/3312 se
  nepotkají s ostatními appkami.
- Prohlížečové testy potřebují `npm --prefix tools/browser install` (udělá `dev.sh test` sám) a knihovny pro Chromium
  (ve WSL rozbalené, viz `dev.sh`). Výsledná videa kontroluje `ffprobe`. Snímky obrazovky jsou v `tools/browser/shots/`.
- Ukázková videa v `tools/fixtures/` (vytvořená ffmpeg): na šířku (VP9), na výšku (25 snímků/s), bez zvuku, video
  z „telefonu“ s otočením a časem natočení (H.264 + AAC) a fotka.
- Kontejner `onese_cron` každou minutu volá plánovač připomínek.
- Zkouška sestřihu na skutečných vteřinách (jak dlouho trvá, co vyleze):
  `node tools/browser/real_compile.mjs http://localhost:8800 "Martínek" bday2025` – 8. 12. 2026: rok Martínka
  (361 vteřin) Full HD na výšku za 2,7 min v Chromiu na počítači, 6:03, 289 MB.

### Jak to je uvnitř

- `web/media.js` – všechno kolem videa: rozbor souboru (délka, rozměr, zvuk), pás snímků, vystřižení vteřiny
  (`makeClip`), fotka → statické video, stahování vteřin s mezipamětí (Cache API) a sestřih (`compile`: snímky přes
  canvas s popiskem, zvuk přes OfflineAudioContext přesně na délku vteřiny, výstup do souboru v úložišti prohlížeče).
- `web/add.js` editor nové vteřiny, `web/project.js` kalendář a detail, `web/compile.js` sestřih, `web/home.js`
  přehled, `web/settings.js` nastavení a koš, `web/push.js` připomínky.
- `web/server/lib/clips.php` – projekty, vteřiny, soubory (vydávání s `Range`, aby šlo přetáčet), koš;
  `push.php` – Web Push bez knihoven (VAPID + aes128gcm přes OpenSSL) a připomínka.
- Soubory: `data/clips/<rok>/<náhodné>.mp4`, `data/thumbs/<rok>/<náhodné>.jpg`. Pod stejným id se video nikdy nemění
  (nahrazení = nová vteřina), proto se smí dlouho cachovat.

## Nasazení na WEDOS

1. **Tabulky**: `web/server/schema.sql` naimportovat v phpMyAdminu do `d307882_master` (jen `CREATE TABLE IF NOT
   EXISTS`, ověřeno i v MariaDB 10.6).
2. **Konfigurace**: `python3 tools/make_env.py --auto` → `tools/out/env.prod.json` (databáze a heslo převezme z Todo,
   tajný klíč a token plánovače vygeneruje).
3. **Nahrání**: `tools/deploy.json` (převzít z jiné appky, `remote_dir` = `/www/subdom/app/1se`), pak
   `python3 tools/deploy.py`. Složka `data/` se nenahrává ani nepřepisuje.
4. **Plánovač připomínek**: cron-job.org (nebo cron na WEDOS) 1× za hodinu (víc není potřeba – připomínka je jednou denně):
   `https://app.makuderovi.cz/1se/server/index.php?r=/api/cron&token=<cron_token>` (token je v `env.prod.json`).
5. **Přenos lokálních dat** (jen při prvním nasazení): SQL pro phpMyAdmin = `schema.sql` + řádky projektů a vteřin
   mimo koš (`mysqldump --no-create-info --compact --complete-insert …` z `onese_db`, jen `INSERT`, ověřit v MariaDB
   10.6) → `tools/out/1se-nasazeni.sql`; videa a náhledy `python3 tools/upload_data.py` (FTP do `data/`, co už na
   serveru je, přeskočí, nakonec porovná velikosti). 9. 12. 2026: 2 projekty, 3050 vteřin, 6100 souborů, 3,1 GB.
6. Na telefonu otevřít adresu, přihlásit se, *Přidat na plochu* a v *Nastavení* zapnout připomínky.

Každá další hotová změna: testy → commit a push → `tools/deploy.py` → ověřit na produkci (bez ptaní, kromě změn databáze).

## Převod z 1SE

Záloha z aplikace 1 Second Everyday (1SE Cloud) se stahuje přes **me.1se.co/account → Account → Request your personal
data → Request Download** (přijde e-mail s odkazem na zip, u nás 21 GB).

Co v zipu je (záloha z Androidu, 7. 12. 2026): `backups.json` (seznam záloh a údaje o vteřinách),
`files/snapshots/manifest-*.json` (stav při každé záloze: projekty a jejich vteřiny se dnem),
`files/snippets/<klíč>/video.mov` (už vystřižená vteřina, ~1 s, H.264 nebo HEVC, často s otočením telefonu) a náhledy,
`files/source-assets/` (celá původní videa, 16 GB – nepotřebujeme). Martínek 1822 vteřin od 11. 12. 2021,
Tomášek 1228 vteřin od 28. 7. 2023, každý den nejvýš jedna.

```bash
python3 -I tools/import_1se.py ~/Downloads/personal-data-….zip --url http://localhost:8800 \
  --birth "Martínek=2021-12-11" --birth "Tomášek=2023-07-28"
```

Skript vezme poslední dokončenou zálohu (= co je teď v 1SE), projekty založí podle 1SE (`source_id = 1se:<id>`),
každou vteřinu převede ffmpeg na stejný formát, jaký dělá appka (MP4 H.264 + AAC, 30 snímků/s, otočení „zapečené“,
delší strana max 1920 px, bez metadat), udělá náhled a nahraje ji přes API ke dni z 1SE (`source = 1se`,
`source_id` = klíč 1SE). Spustit znovu jde kdykoli – co už v appce je, přeskočí.

Popisky (`diary_text`) jsou v záloze všechny prázdné. Pár vteřin si 1SE uložilo poškozených (obraz kratší než
vteřina, výjimečně jen jeden snímek) – převod pak drží poslední snímek. Když se najde původní celé video (poznat se dá
podle `creation_time` ve videu = `media_created_at` z 1SE), vteřina se vystřihne znovu ze stejného místa jako v 1SE
a nahradí poškozenou (ta jde do koše): `--original "Jméno:RRRR-MM-DD=cesta k videu"`. Nakonec porovná, že v appce je každá
vteřina ze zálohy právě jednou a ke správnému dni. Na produkci se nepřevádí znovu – přenesou se lokální data.
