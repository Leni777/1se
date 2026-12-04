<?php
// API appky 1se. Volá se jako server/index.php?r=/api/<cesta>&další=parametry
// (na WEDOS kořenový .htaccess posílá neexistující cesty na index.html, proto přes skutečný soubor).
declare(strict_types=1);

require __DIR__ . '/lib/util.php';
require __DIR__ . '/lib/db.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/clips.php';
require __DIR__ . '/lib/push.php';

/** Konfigurace ze server/env.json (není v gitu, na hosting se nahrává zvlášť). */
function env(string $key, $default = null)
{
    static $env = null;
    if ($env === null) {
        $env = json_decode((string) @file_get_contents(getenv('ONESE_ENV') ?: __DIR__ . '/env.json'), true);
        if (!is_array($env)) {
            throw new RuntimeException('Chybí nebo je poškozený server/env.json');
        }
        if (getenv('ONESE_DB_NAME')) {  // lokální testy proti samostatné databázi
            $env['db']['name'] = getenv('ONESE_DB_NAME');
        }
    }
    return $env[$key] ?? $default;
}

function tz(): string
{
    return (string) env('timezone', 'Europe/Prague');
}

$routes = [];
function route(string $method, string $path, callable $h): void
{
    global $routes;
    $routes[] = [$method, '#^' . preg_replace('#:(\w+)#', '(?P<$1>[^/]+)', $path) . '$#', $h];
}

// ------------------------------------------------------------------ přihlášení

route('POST', '/api/login', function () {
    $p = read_json()['password'] ?? null;
    check_login(is_string($p) ? $p : '');
    set_session_cookie();
    return ['ok' => true];
});

route('POST', '/api/logout', function () {
    clear_session_cookie();
    return ['ok' => true];
});

// ------------------------------------------------------------------ projekty

route('GET', '/api/bootstrap', function () {
    require_session();
    $today = today_local(tz());
    return ['today' => $today, 'projects' => projects_list($today), 'reminder' => reminder_settings(),
        'push' => ['key' => vapid_keys()['public'], 'devices' => push_devices()]];
});

route('POST', '/api/projects', function () {
    require_session();
    return ['project' => project_create(read_json())];
});

route('PUT', '/api/projects/:id', function ($p) {
    require_session();
    return ['project' => project_update(int_id($p['id'], 'id'), read_json())];
});

route('DELETE', '/api/projects/:id', function ($p) {
    require_session();
    project_delete(int_id($p['id'], 'id'));
    return ['ok' => true];
});

route('POST', '/api/projects/:id/restore', function ($p) {
    require_session();
    return ['project' => project_restore(int_id($p['id'], 'id'))];
});

route('POST', '/api/projects/order', function () {
    require_session();
    projects_reorder((array) (read_json()['ids'] ?? []));
    return ['ok' => true];
});

route('GET', '/api/projects/:id/months', function ($p) {
    require_session();
    return ['months' => clips_months(int_id($p['id'], 'id'))];
});

// ------------------------------------------------------------------ vteřiny

route('GET', '/api/clips', function () {
    require_session();
    return ['clips' => clips_list(int_id($_GET['project'] ?? null, 'projekt'), opt_date($_GET['from'] ?? null, 'od'), opt_date($_GET['to'] ?? null, 'do'))];
});

route('POST', '/api/clips', function () {
    require_session();
    return clip_upload();
});

route('PUT', '/api/clips/:id', function ($p) {
    require_session();
    return ['clip' => clip_update(int_id($p['id'], 'id'), read_json())];
});

route('DELETE', '/api/clips/:id', function ($p) {
    require_session();
    clip_delete(int_id($p['id'], 'id'));
    return ['ok' => true];
});

route('POST', '/api/clips/:id/restore', function ($p) {
    require_session();
    return ['clip' => clip_restore(int_id($p['id'], 'id'))];
});

route('POST', '/api/clips/order', function () {
    require_session();
    clips_reorder((array) (read_json()['ids'] ?? []));
    return ['ok' => true];
});

route('GET', '/api/clips/:id/video', function ($p) {
    clip_serve(int_id($p['id'], 'id'), 'video');
    return null;  // odpověď už je odeslaná (soubor)
});

route('HEAD', '/api/clips/:id/video', function ($p) {
    clip_serve(int_id($p['id'], 'id'), 'video');
    return null;
});

route('GET', '/api/clips/:id/thumb', function ($p) {
    clip_serve(int_id($p['id'], 'id'), 'thumb');
    return null;
});

// ------------------------------------------------------------------ koš, místo

route('GET', '/api/trash', function () {
    require_session();
    return trash() + ['storage' => storage_stats()];
});

route('DELETE', '/api/trash/clips/:id', function ($p) {
    require_session();
    $id = int_id($p['id'], 'id');
    if (!q_one('SELECT id FROM onese_clips WHERE id = ? AND deleted_at IS NOT NULL', [$id])) {
        throw new HttpError(404, 'Vteřina v koši není');
    }
    clip_purge($id);
    return ['ok' => true];
});

// ------------------------------------------------------------------ připomínka (Web Push)

route('PUT', '/api/reminder', function () {
    require_session();
    return ['reminder' => reminder_save(read_json())];
});

route('POST', '/api/push/subscribe', function () {
    require_session();
    push_subscribe(read_json());
    return ['ok' => true, 'devices' => push_devices()];
});

route('POST', '/api/push/unsubscribe', function () {
    require_session();
    push_unsubscribe(read_json());
    return ['ok' => true, 'devices' => push_devices()];
});

route('POST', '/api/push/test', function () {
    require_session();
    return ['results' => push_to_all(['title' => '1se', 'body' => 'Připomínky fungují 🎬', 'tag' => 'test', 'url' => './#/nastaveni'])];
});

// plánovač (cron na WEDOS 1× za hodinu, token v adrese)
route('GET', '/api/cron', function () {
    require_token('cron_token');
    $out = run_reminder();
    $out['purged'] = purge_old_trash();
    return $out;
});

// ------------------------------------------------------------------ obsluha požadavku

function handle(): void
{
    global $routes;
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $path = is_string($_GET['r'] ?? null) ? $_GET['r'] : '';
    foreach ($routes as [$m, $re, $h]) {
        if ($m === $method && preg_match($re, $path, $mm)) {
            $params = array_filter($mm, 'is_string', ARRAY_FILTER_USE_KEY);
            try {
                $out = $h($params);
            } catch (PDOException $e) {
                if (!is_missing_table($e)) {
                    throw $e;
                }
                ensure_schema();  // první spuštění: založit tabulky a zkusit znovu
                $out = $h($params);
            }
            if ($out !== null) {
                json_out($out);
            }
            return;
        }
    }
    throw new HttpError(404, 'Nenalezeno');
}

try {
    handle();
} catch (HttpError $e) {
    json_out(['error' => $e->getMessage()], $e->status);
} catch (Throwable $e) {
    error_log('1se: ' . $e);
    json_out(['error' => 'Chyba serveru'] + (has_session_safe() ? ['detail' => get_class($e) . ': ' . $e->getMessage()] : []), 500);
}

/** Podrobnosti chyby jen pro přihlášené. */
function has_session_safe(): bool
{
    try {
        return has_session();
    } catch (Throwable $e) {
        return false;
    }
}
