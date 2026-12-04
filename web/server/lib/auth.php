<?php
// Přihlášení heslem (podepsaná cookie na rok) a token pro plánovač připomínek.
declare(strict_types=1);

const SESSION_COOKIE = 'onese';
const SESSION_DAYS = 365;

/** Cesta appky z URL požadavku: /1se/server/index.php → /1se/ (lokálně /). */
function app_base_path(): string
{
    $u = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
    $pos = strpos($u, '/server/index.php');
    return $pos === false ? '/' : substr($u, 0, $pos) . '/';
}

function set_session_cookie(): void
{
    $payload = b64url((string) json_encode(['exp' => (time() + SESSION_DAYS * 86400) * 1000]));
    $sig = b64url(hash_hmac('sha256', $payload, env('session_secret'), true));
    setcookie(SESSION_COOKIE, "$payload.$sig", [
        'expires' => time() + SESSION_DAYS * 86400,
        'path' => app_base_path(),  // na app.makuderovi.cz sdílí doménu víc appek
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

function clear_session_cookie(): void
{
    setcookie(SESSION_COOKIE, '', ['expires' => 1, 'path' => app_base_path(), 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
}

function has_session(): bool
{
    $parts = explode('.', (string) ($_COOKIE[SESSION_COOKIE] ?? ''));
    if (count($parts) !== 2) {
        return false;
    }
    [$payload, $sig] = $parts;
    $expected = b64url(hash_hmac('sha256', $payload, env('session_secret'), true));
    if (!hash_equals($expected, $sig)) {
        return false;
    }
    $data = json_decode(b64url_decode($payload), true);
    return is_array($data) && is_numeric($data['exp'] ?? null) && $data['exp'] > microtime(true) * 1000;
}

function require_session(): void
{
    if (!has_session()) {
        throw new HttpError(401, 'Nepřihlášeno');
    }
}

/** Token z hlavičky X-Api-Token, Authorization: Bearer, nebo z ?token= (cron na hostingu umí jen adresu). */
function request_token(): string
{
    $h = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if (preg_match('/^Bearer\s+(.+)$/i', trim($h), $m)) {
        return trim($m[1]);
    }
    $x = trim((string) ($_SERVER['HTTP_X_API_TOKEN'] ?? ''));
    if ($x !== '') {
        return $x;
    }
    return is_string($_GET['token'] ?? null) ? trim($_GET['token']) : '';
}

function require_token(string $envKey): void
{
    $expected = (string) env($envKey, '');
    if ($expected === '') {
        throw new HttpError(503, 'Token není nastavený');
    }
    $got = request_token();
    if ($got === '' || !hash_equals($expected, $got)) {
        throw new HttpError(401, 'Neplatný token');
    }
}

/** Ochrana proti hádání hesla: max. 10 pokusů za 15 minut. */
function check_login(string $password): void
{
    $raw = kv_get('login_fail');
    $fail = $raw ? json_decode($raw, true) : null;
    if (!is_array($fail) || time() - (int) ($fail['since'] ?? 0) > 15 * 60) {
        $fail = ['n' => 0, 'since' => time()];
    }
    if ($fail['n'] >= 10) {
        throw new HttpError(429, 'Příliš mnoho pokusů, zkus to za chvíli.');
    }
    $hash = (string) env('app_password_hash', '');
    if ($hash === '' || !password_verify($password, $hash)) {
        $fail['n']++;
        kv_set('login_fail', json_encode($fail));
        throw new HttpError(401, 'Špatné heslo');
    }
    kv_set('login_fail', null);
}
