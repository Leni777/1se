<?php
// Pomocné funkce: JSON odpovědi, chyby, data jako řetězce YYYY-MM-DD, časy v UTC.
declare(strict_types=1);

final class HttpError extends Exception
{
    public int $status;

    public function __construct(int $status, string $message)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

function json_out($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
}

function utc(): DateTimeZone
{
    static $z = null;
    return $z ??= new DateTimeZone('UTC');
}

function assert_date($s, string $name = 'datum'): string
{
    if (!is_string($s) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $s, $m) || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
        throw new HttpError(400, "Neplatné datum ($name)");
    }
    return $s;
}

/** Datum nebo null (prázdná hodnota = bez data). */
function opt_date($s, string $name = 'datum'): ?string
{
    return ($s === null || $s === '') ? null : assert_date($s, $name);
}

function add_days(string $date, int $n): string
{
    [$y, $m, $d] = array_map('intval', explode('-', $date));
    return gmdate('Y-m-d', gmmktime(0, 0, 0, $m, $d + $n, $y));
}

function today_local(string $tz): string
{
    return (new DateTimeImmutable('now', new DateTimeZone($tz)))->format('Y-m-d');
}

/** Teď v UTC ve formátu sloupců DATETIME. */
function now_utc(): string
{
    return gmdate('Y-m-d H:i:s');
}

/** UTC DATETIME z databáze → ISO 8601 se Z (pro prohlížeč). */
function utc_iso(?string $dt): ?string
{
    return $dt === null ? null : str_replace(' ', 'T', $dt) . 'Z';
}

/** ISO čas z prohlížeče (2026-12-03T17:05:00.000Z) → UTC DATETIME, nebo null. */
function opt_utc($s): ?string
{
    if (!is_string($s) || $s === '') {
        return null;
    }
    $t = strtotime($s);
    return $t === false || $t < 0 ? null : gmdate('Y-m-d H:i:s', $t);
}

function int_id($v, string $name): int
{
    if (is_int($v) && $v > 0) {
        return $v;
    }
    if (is_string($v) && ctype_digit($v) && (int) $v > 0) {
        return (int) $v;
    }
    throw new HttpError(400, "Neplatné číslo ($name)");
}

function clean_str($v, int $max, string $name): string
{
    if (!is_string($v)) {
        throw new HttpError(400, "Chybí text ($name)");
    }
    return mb_substr(trim($v), 0, $max);
}

/** Tělo požadavku (čte se jen jednou). */
function raw_body(): string
{
    static $raw = null;
    return $raw ??= (string) file_get_contents('php://input');
}

function read_json(): array
{
    $data = json_decode(raw_body(), true);
    if (!is_array($data)) {
        throw new HttpError(400, 'Neplatný JSON');
    }
    return $data;
}

function b64url(string $bin): string
{
    return rtrim(strtr(base64_encode($bin), '+/', '-_'), '=');
}

function b64url_decode(string $s): string
{
    return (string) base64_decode(strtr($s, '-_', '+/'));
}
