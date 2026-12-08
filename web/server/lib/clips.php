<?php
// Projekty (jeden pro každé dítě) a vteřiny (krátká videa s datem). Videa a náhledy jsou soubory ve složce data/
// (z webu zakázaná), v databázi je jen popis. Stříhání a sestřih dělá prohlížeč, server jen ukládá a vydává soubory.
declare(strict_types=1);

const ORIENTATIONS = ['landscape', 'portrait', 'square'];
const MAX_VIDEO = 60 * 1024 * 1024;   // jedna vteřina má obvykle 1–3 MB
const MAX_THUMB = 2 * 1024 * 1024;
const TRASH_DAYS = 30;                // smazané vteřiny se po 30 dnech smažou i se souborem

/** Složka s videi a náhledy (lokálně web/data, v testech jinde). */
function data_dir(): string
{
    $d = getenv('ONESE_DATA_DIR') ?: (string) env('data_dir', '');
    return rtrim($d !== '' ? $d : dirname(__DIR__, 2) . '/data', '/');
}

function ensure_dir(string $sub): string
{
    $dir = data_dir() . '/' . $sub;
    if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
        throw new RuntimeException("Nejde vytvořit složku $dir");
    }
    if (!is_file(data_dir() . '/.htaccess')) {  // pojistka: data/ jsou z webu zakázaná už v app/.htaccess
        @file_put_contents(data_dir() . '/.htaccess', "Require all denied\n");
    }
    return $dir;
}

// ------------------------------------------------------------------ projekty

function project_out(array $p): array
{
    return [
        'id' => (int) $p['id'],
        'name' => $p['name'],
        'color' => $p['color'],
        'orientation' => $p['orientation'],
        'birth_date' => $p['birth_date'],
        'sort_order' => (int) $p['sort_order'],
        'source_id' => $p['source_id'],
    ];
}

function project_row(int $id): array
{
    $p = q_one('SELECT * FROM onese_projects WHERE id = ? AND deleted_at IS NULL', [$id]);
    if (!$p) {
        throw new HttpError(404, 'Projekt neexistuje');
    }
    return $p;
}

/** Projekty se souhrnem: počet vteřin, první a poslední den, dnešní vteřina, poslední náhled. */
function projects_list(string $today): array
{
    $stats = [];
    foreach (q_all('SELECT project_id, COUNT(*) AS n, COUNT(DISTINCT day) AS days, MIN(day) AS first_day, MAX(day) AS last_day,
            SUM(size) AS bytes, SUM(duration_ms) AS ms, SUM(day = ?) AS today_n
        FROM onese_clips WHERE deleted_at IS NULL GROUP BY project_id', [$today]) as $s) {
        $stats[(int) $s['project_id']] = $s;
    }
    $out = [];
    foreach (q_all('SELECT * FROM onese_projects WHERE deleted_at IS NULL ORDER BY sort_order, id') as $p) {
        $s = $stats[(int) $p['id']] ?? null;
        $last = $s ? q_one('SELECT id, thumb FROM onese_clips WHERE project_id = ? AND deleted_at IS NULL AND thumb IS NOT NULL ORDER BY day DESC, position DESC, id DESC LIMIT 1', [$p['id']]) : null;
        $out[] = project_out($p) + [
            'clips' => $s ? (int) $s['n'] : 0,
            'days' => $s ? (int) $s['days'] : 0,
            'first_day' => $s['first_day'] ?? null,
            'last_day' => $s['last_day'] ?? null,
            'bytes' => $s ? (int) $s['bytes'] : 0,
            'seconds' => $s ? round((int) $s['ms'] / 1000, 1) : 0,
            'today' => $s ? (int) $s['today_n'] : 0,
            'streak' => streak((int) $p['id'], $today),
            'last_thumb' => $last && $last['thumb'] ? (int) $last['id'] : null,
        ];
    }
    return $out;
}

/** Kolik dní v řadě (končící dneškem nebo včerejškem) má projekt vteřinu. */
function streak(int $projectId, string $today): int
{
    $days = array_column(q_all('SELECT DISTINCT day FROM onese_clips WHERE project_id = ? AND deleted_at IS NULL AND day <= ? AND day >= ?
        ORDER BY day DESC', [$projectId, $today, add_days($today, -3700)]), 'day');
    if (!$days) {
        return 0;
    }
    $expect = $days[0] === $today ? $today : add_days($today, -1);
    $n = 0;
    foreach ($days as $d) {
        if ($d !== $expect) {
            break;
        }
        $n++;
        $expect = add_days($expect, -1);
    }
    return $n;
}

function project_fields(array $in, array $cur = []): array
{
    $f = [];
    if (array_key_exists('name', $in) || !$cur) {
        $name = clean_str($in['name'] ?? null, 100, 'název');
        if ($name === '') {
            throw new HttpError(400, 'Projekt musí mít název');
        }
        $f['name'] = $name;
    }
    if (array_key_exists('color', $in)) {
        if (!is_string($in['color']) || !preg_match('/^#[0-9a-f]{6}$/i', $in['color'])) {
            throw new HttpError(400, 'Neplatná barva');
        }
        $f['color'] = strtolower($in['color']);
    }
    if (array_key_exists('orientation', $in)) {
        if (!in_array($in['orientation'], ORIENTATIONS, true)) {
            throw new HttpError(400, 'Neplatný formát (na šířku / na výšku / čtverec)');
        }
        $f['orientation'] = $in['orientation'];
    }
    if (array_key_exists('birth_date', $in)) {
        $f['birth_date'] = opt_date($in['birth_date'], 'datum narození');
    }
    return $f;
}

function project_create(array $in): array
{
    $f = project_fields($in);
    $f['sort_order'] = (int) (q_one('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM onese_projects')['n']);
    if (is_string($in['source_id'] ?? null) && $in['source_id'] !== '') {
        $f['source_id'] = mb_substr($in['source_id'], 0, 100);
    }
    $cols = implode(', ', array_keys($f));
    q("INSERT INTO onese_projects ($cols) VALUES (" . implode(', ', array_fill(0, count($f), '?')) . ')', array_values($f));
    return project_out(project_row(last_id()));
}

function project_update(int $id, array $in): array
{
    $cur = project_row($id);
    $f = project_fields($in, $cur);
    if ($f) {
        $set = implode(', ', array_map(fn($k) => "$k = ?", array_keys($f)));
        q("UPDATE onese_projects SET $set WHERE id = ?", [...array_values($f), $id]);
    }
    return project_out(project_row($id));
}

/** Smazání projektu: jde do koše i se všemi vteřinami (vrátit jde do 30 dnů). */
function project_delete(int $id): void
{
    project_row($id);
    q('UPDATE onese_projects SET deleted_at = ? WHERE id = ?', [now_utc(), $id]);
}

function project_restore(int $id): array
{
    q('UPDATE onese_projects SET deleted_at = NULL WHERE id = ?', [$id]);
    return project_out(project_row($id));
}

/** Pořadí projektů (ids v novém pořadí). */
function projects_reorder(array $ids): void
{
    tx(function () use ($ids) {
        foreach (array_values($ids) as $i => $id) {
            q('UPDATE onese_projects SET sort_order = ? WHERE id = ?', [$i + 1, int_id($id, 'id')]);
        }
    });
}

// ------------------------------------------------------------------ vteřiny

function clip_out(array $c): array
{
    return [
        'id' => (int) $c['id'],
        'project_id' => (int) $c['project_id'],
        'day' => $c['day'],
        'position' => (int) $c['position'],
        'duration' => round((int) $c['duration_ms'] / 1000, 3),
        'width' => (int) $c['width'],
        'height' => (int) $c['height'],
        'size' => (int) $c['size'],
        'note' => $c['note'],
        'thumb' => $c['thumb'] !== null,
        'source' => $c['source'],
        'source_id' => $c['source_id'],
        'taken_at' => utc_iso($c['taken_at']),
        'deleted_at' => utc_iso($c['deleted_at'] ?? null),
    ];
}

function clip_row(int $id, bool $withDeleted = false): array
{
    $c = q_one('SELECT * FROM onese_clips WHERE id = ?' . ($withDeleted ? '' : ' AND deleted_at IS NULL'), [$id]);
    if (!$c) {
        throw new HttpError(404, 'Vteřina neexistuje');
    }
    return $c;
}

/** Vteřiny projektu v rozmezí dnů (včetně), seřazené podle dne a pořadí. */
function clips_list(int $projectId, ?string $from, ?string $to): array
{
    project_row($projectId);
    $sql = 'SELECT * FROM onese_clips WHERE project_id = ? AND deleted_at IS NULL';
    $p = [$projectId];
    if ($from) {
        $sql .= ' AND day >= ?';
        $p[] = $from;
    }
    if ($to) {
        $sql .= ' AND day <= ?';
        $p[] = $to;
    }
    return array_map('clip_out', q_all("$sql ORDER BY day, position, id", $p));
}

/** Počet vteřin po měsících (pro přehled roku a výběr sestřihu). */
function clips_months(int $projectId): array
{
    project_row($projectId);
    return array_map(fn($r) => ['month' => $r['m'], 'clips' => (int) $r['n'], 'days' => (int) $r['d'], 'seconds' => round((int) $r['ms'] / 1000, 1)],
        q_all("SELECT DATE_FORMAT(day, '%Y-%m') AS m, COUNT(*) AS n, COUNT(DISTINCT day) AS d, SUM(duration_ms) AS ms
            FROM onese_clips WHERE project_id = ? AND deleted_at IS NULL GROUP BY m ORDER BY m", [$projectId]));
}

/** Je to MP4 / MOV (krabice ftyp na začátku)? */
function is_mp4(string $path): bool
{
    $h = (string) @file_get_contents($path, false, null, 0, 12);
    return strlen($h) === 12 && substr($h, 4, 4) === 'ftyp';
}

/**
 * Nahrání vteřiny (multipart: video = MP4 už ustřižené v prohlížeči, thumb = JPEG náhled, ostatní pole popis).
 * S replace = id se původní vteřina přesune do koše (nová dostane její den a pořadí).
 */
function clip_upload(): array
{
    $v = $_FILES['video'] ?? null;
    if (!is_array($v) || ($v['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
        $code = is_array($v) ? (int) $v['error'] : UPLOAD_ERR_NO_FILE;
        throw new HttpError($code === UPLOAD_ERR_INI_SIZE || $code === UPLOAD_ERR_FORM_SIZE ? 413 : 400,
            $code === UPLOAD_ERR_INI_SIZE || $code === UPLOAD_ERR_FORM_SIZE ? 'Video je moc velké' : 'Chybí video');
    }
    if ($v['size'] > MAX_VIDEO) {
        throw new HttpError(413, 'Video je moc velké (víc než 60 MB)');
    }
    if (!is_mp4($v['tmp_name'])) {
        throw new HttpError(400, 'Tohle není video MP4');
    }
    $projectId = int_id($_POST['project_id'] ?? null, 'projekt');
    project_row($projectId);
    $day = assert_date($_POST['day'] ?? null, 'den');
    $dur = filter_var($_POST['duration'] ?? null, FILTER_VALIDATE_FLOAT);
    $w = filter_var($_POST['width'] ?? null, FILTER_VALIDATE_INT);
    $h = filter_var($_POST['height'] ?? null, FILTER_VALIDATE_INT);
    if ($dur === false || $dur <= 0 || $dur > 60 || !$w || !$h || $w < 16 || $h < 16 || $w > 8192 || $h > 8192) {
        throw new HttpError(400, 'Neplatná délka nebo rozměr videa');
    }
    $note = is_string($_POST['note'] ?? null) ? mb_substr(trim($_POST['note']), 0, 500) : '';
    $source = ($_POST['source'] ?? '') === '1se' ? '1se' : 'app';
    $sourceId = is_string($_POST['source_id'] ?? null) && $_POST['source_id'] !== '' ? mb_substr($_POST['source_id'], 0, 100) : null;
    $replace = isset($_POST['replace']) && $_POST['replace'] !== '' ? clip_row(int_id($_POST['replace'], 'nahrazovaná vteřina')) : null;
    // import podruhé nic nezdvojí; nahrazení (vteřina z 1SE znovu vystřižená z původního videa) ano
    if (!$replace && $sourceId !== null && ($dup = q_one('SELECT * FROM onese_clips WHERE source = ? AND source_id = ? AND project_id = ? AND deleted_at IS NULL', [$source, $sourceId, $projectId]))) {
        return ['clip' => clip_out($dup), 'duplicate' => true];
    }

    $name = bin2hex(random_bytes(12));
    $file = substr($day, 0, 4) . "/$name.mp4";
    $dir = ensure_dir('clips/' . substr($day, 0, 4));
    if (!move_uploaded_file($v['tmp_name'], "$dir/$name.mp4")) {
        throw new RuntimeException('Video se nepodařilo uložit');
    }
    $thumb = null;
    $t = $_FILES['thumb'] ?? null;
    if (is_array($t) && ($t['error'] ?? 1) === UPLOAD_ERR_OK && $t['size'] <= MAX_THUMB) {
        $info = @getimagesize($t['tmp_name']);
        if ($info && $info[2] === IMAGETYPE_JPEG) {
            $tdir = ensure_dir('thumbs/' . substr($day, 0, 4));
            if (move_uploaded_file($t['tmp_name'], "$tdir/$name.jpg")) {
                $thumb = substr($day, 0, 4) . "/$name.jpg";
            }
        }
    }
    $id = tx(function () use ($projectId, $day, $file, $thumb, $v, $dur, $w, $h, $note, $source, $sourceId, $replace) {
        if ($replace) {
            $day = $replace['day'];
            $pos = (int) $replace['position'];
            q('UPDATE onese_clips SET deleted_at = ? WHERE id = ?', [now_utc(), $replace['id']]);
        } else {
            $pos = (int) q_one('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM onese_clips WHERE project_id = ? AND day = ? AND deleted_at IS NULL', [$projectId, $day])['n'];
        }
        q('INSERT INTO onese_clips (project_id, day, position, file, thumb, size, duration_ms, width, height, note, taken_at, source, source_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$replace ? (int) $replace['project_id'] : $projectId, $day, $pos, $file, $thumb, (int) $v['size'], (int) round($dur * 1000), $w, $h,
                $note !== '' ? $note : null, opt_utc($_POST['taken_at'] ?? null), $source, $sourceId, now_utc()]);
        return last_id();
    });
    purge_old_trash();
    return ['clip' => clip_out(clip_row($id))] + ($replace ? ['replaced' => (int) $replace['id']] : []);
}

/** Změna dne nebo poznámky (video se nemění). */
function clip_update(int $id, array $in): array
{
    $c = clip_row($id);
    if (array_key_exists('note', $in)) {
        $note = $in['note'] === null ? '' : clean_str($in['note'], 500, 'poznámka');
        q('UPDATE onese_clips SET note = ? WHERE id = ?', [$note !== '' ? $note : null, $id]);
    }
    if (array_key_exists('day', $in) && $in['day'] !== $c['day']) {
        $day = assert_date($in['day'], 'den');
        $pos = (int) q_one('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM onese_clips WHERE project_id = ? AND day = ? AND deleted_at IS NULL', [$c['project_id'], $day])['n'];
        q('UPDATE onese_clips SET day = ?, position = ? WHERE id = ?', [$day, $pos, $id]);
    }
    if (array_key_exists('project_id', $in) && (int) $in['project_id'] !== (int) $c['project_id']) {
        $pid = int_id($in['project_id'], 'projekt');
        project_row($pid);
        $cur = clip_row($id);
        $pos = (int) q_one('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM onese_clips WHERE project_id = ? AND day = ? AND deleted_at IS NULL', [$pid, $cur['day']])['n'];
        q('UPDATE onese_clips SET project_id = ?, position = ? WHERE id = ?', [$pid, $pos, $id]);
    }
    return clip_out(clip_row($id));
}

/** Pořadí vteřin jednoho dne (ids v novém pořadí). */
function clips_reorder(array $ids): void
{
    tx(function () use ($ids) {
        foreach (array_values($ids) as $i => $id) {
            q('UPDATE onese_clips SET position = ? WHERE id = ?', [$i, int_id($id, 'id')]);
        }
    });
}

function clip_delete(int $id): void
{
    clip_row($id);
    q('UPDATE onese_clips SET deleted_at = ? WHERE id = ?', [now_utc(), $id]);
}

function clip_restore(int $id): array
{
    $c = clip_row($id, true);
    $pos = (int) q_one('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM onese_clips WHERE project_id = ? AND day = ? AND deleted_at IS NULL', [$c['project_id'], $c['day']])['n'];
    q('UPDATE onese_clips SET deleted_at = NULL, position = ? WHERE id = ?', [$pos, $id]);
    if (q_one('SELECT id FROM onese_projects WHERE id = ? AND deleted_at IS NOT NULL', [$c['project_id']])) {
        q('UPDATE onese_projects SET deleted_at = NULL WHERE id = ?', [$c['project_id']]);  // vrátit i smazaný projekt
    }
    return clip_out(clip_row($id));
}

/** Koš: smazané vteřiny a projekty (posledních 30 dnů). */
function trash(): array
{
    return [
        'clips' => array_map(fn($c) => clip_out($c) + ['project' => $c['pname']],
            q_all('SELECT c.*, p.name AS pname FROM onese_clips c JOIN onese_projects p ON p.id = c.project_id
                WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC LIMIT 500')),
        'projects' => array_map(fn($p) => project_out($p) + ['deleted_at' => utc_iso($p['deleted_at']),
                'clips' => (int) q_one('SELECT COUNT(*) AS n FROM onese_clips WHERE project_id = ? AND deleted_at IS NULL', [$p['id']])['n']],
            q_all('SELECT * FROM onese_projects WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC')),
        'days' => TRASH_DAYS,
    ];
}

/** Natrvalo smazat vteřinu (soubor i řádek). */
function clip_purge(int $id): void
{
    $c = q_one('SELECT * FROM onese_clips WHERE id = ?', [$id]);
    if (!$c) {
        return;
    }
    @unlink(data_dir() . '/clips/' . $c['file']);
    if ($c['thumb']) {
        @unlink(data_dir() . '/thumbs/' . $c['thumb']);
    }
    q('DELETE FROM onese_clips WHERE id = ?', [$id]);
}

/** Po 30 dnech v koši se vteřiny a projekty smažou natrvalo (volá se při nahrávání a z plánovače). */
function purge_old_trash(): int
{
    $limit = gmdate('Y-m-d H:i:s', time() - TRASH_DAYS * 86400);
    $n = 0;
    foreach (q_all('SELECT id FROM onese_clips WHERE deleted_at IS NOT NULL AND deleted_at < ? LIMIT 200', [$limit]) as $c) {
        clip_purge((int) $c['id']);
        $n++;
    }
    foreach (q_all('SELECT id FROM onese_projects WHERE deleted_at IS NOT NULL AND deleted_at < ?', [$limit]) as $p) {
        foreach (q_all('SELECT id FROM onese_clips WHERE project_id = ? LIMIT 2000', [$p['id']]) as $c) {
            clip_purge((int) $c['id']);
            $n++;
        }
        if (!q_one('SELECT id FROM onese_clips WHERE project_id = ? LIMIT 1', [$p['id']])) {
            q('DELETE FROM onese_projects WHERE id = ?', [$p['id']]);
        }
    }
    return $n;
}

// ------------------------------------------------------------------ soubory

/**
 * Vydá soubor s podporou Range (přehrávač videa si říká o části souboru, bez toho nejde přetáčet).
 * Obsah se pod stejným id nemění (nahrazení = nová vteřina), proto se smí dlouho cachovat.
 */
function send_file(string $path, string $mime): void
{
    $size = filesize($path);
    $start = 0;
    $end = $size - 1;
    header('Accept-Ranges: bytes');
    header('Content-Type: ' . $mime);
    header('Cache-Control: private, max-age=31536000, immutable');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'");
    $range = (string) ($_SERVER['HTTP_RANGE'] ?? '');
    if ($range !== '' && preg_match('/^bytes=(\d*)-(\d*)$/', trim($range), $m) && ($m[1] !== '' || $m[2] !== '')) {
        if ($m[1] === '') {  // posledních N bajtů
            $start = max(0, $size - (int) $m[2]);
        } else {
            $start = (int) $m[1];
            $end = $m[2] !== '' ? min((int) $m[2], $size - 1) : $size - 1;
        }
        if ($start > $end || $start >= $size) {
            http_response_code(416);
            header("Content-Range: bytes */$size");
            return;
        }
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
    }
    $len = $end - $start + 1;
    header("Content-Length: $len");
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
        return;
    }
    $f = fopen($path, 'rb');
    fseek($f, $start);
    while ($len > 0 && !feof($f)) {
        $chunk = fread($f, (int) min(1 << 16, $len));
        if ($chunk === false) {
            break;
        }
        echo $chunk;
        $len -= strlen($chunk);
    }
    fclose($f);
}

function clip_serve(int $id, string $what): void
{
    require_session();
    $c = q_one('SELECT file, thumb FROM onese_clips WHERE id = ?', [$id]);  // i v koši (náhled v koši)
    $rel = $c ? ($what === 'thumb' ? $c['thumb'] : $c['file']) : null;
    $path = $rel ? data_dir() . ($what === 'thumb' ? '/thumbs/' : '/clips/') . $rel : '';
    if (!$rel || !is_file($path)) {
        throw new HttpError(404, $what === 'thumb' ? 'Náhled neexistuje' : 'Video neexistuje');
    }
    send_file($path, $what === 'thumb' ? 'image/jpeg' : 'video/mp4');
}

/** Kolik místa zabírají videa (pro Nastavení). */
function storage_stats(): array
{
    $r = q_one('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM onese_clips');
    $t = q_one('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM onese_clips WHERE deleted_at IS NOT NULL');
    return ['clips' => (int) $r['n'], 'bytes' => (int) $r['bytes'], 'trash_clips' => (int) $t['n'], 'trash_bytes' => (int) $t['bytes']];
}
