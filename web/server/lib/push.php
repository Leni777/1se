<?php
// Upozornění přes Web Push (RFC 8030/8291/8292) bez knihoven: VAPID podpis ES256 a šifrování aes128gcm
// jen pomocí OpenSSL, které má PHP na hostingu vždy.
declare(strict_types=1);

/** Hlavička DER pro veřejný klíč P-256 (SubjectPublicKeyInfo), za ní následuje 65 bajtů bodu. */
const P256_SPKI_PREFIX = '3059301306072a8648ce3d020106082a8648ce3d030107034200';

/** Klíče VAPID: vygenerují se při prvním použití a uloží do databáze. */
function vapid_keys(): array
{
    $raw = kv_get('vapid');
    if (!$raw) {
        $k = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if (!$k || !openssl_pkey_export($k, $pem)) {
            throw new RuntimeException('OpenSSL neumí vytvořit klíč: ' . openssl_error_string());
        }
        $raw = kv_init('vapid', json_encode(['private_pem' => $pem, 'public' => b64url(ec_public_raw($k))]));
    }
    return json_decode($raw, true);
}

/** Veřejný klíč jako nekomprimovaný bod 0x04 || X || Y (65 bajtů). */
function ec_public_raw($key): string
{
    $d = openssl_pkey_get_details($key);
    return "\x04" . str_pad($d['ec']['x'], 32, "\0", STR_PAD_LEFT) . str_pad($d['ec']['y'], 32, "\0", STR_PAD_LEFT);
}

function ec_public_from_raw(string $raw)
{
    if (strlen($raw) !== 65 || $raw[0] !== "\x04") {
        throw new HttpError(400, 'Neplatný klíč zařízení');
    }
    $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode(hex2bin(P256_SPKI_PREFIX) . $raw), 64, "\n") . "-----END PUBLIC KEY-----\n";
    $k = openssl_pkey_get_public($pem);
    if (!$k) {
        throw new HttpError(400, 'Neplatný klíč zařízení');
    }
    return $k;
}

/** Podpis ECDSA z OpenSSL (DER) → 64 bajtů r || s, jak ho chce JWT. */
function der_to_jose(string $der): string
{
    $pos = 2;
    if (ord($der[1]) & 0x80) {
        $pos += ord($der[1]) & 0x7f;
    }
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        $len = ord($der[$pos + 1]);
        $int = ltrim(substr($der, $pos + 2, $len), "\0");
        $out .= str_pad($int, 32, "\0", STR_PAD_LEFT);
        $pos += 2 + $len;
    }
    return $out;
}

function vapid_header(string $endpoint, array $keys, ?int $now = null): string
{
    $p = parse_url($endpoint);
    $aud = $p['scheme'] . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '');
    $head = b64url('{"typ":"JWT","alg":"ES256"}');
    $claims = b64url((string) json_encode(['aud' => $aud, 'exp' => ($now ?? time()) + 12 * 3600,
        'sub' => (string) env('vapid_subject', 'mailto:1se@makuderovi.cz')], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign("$head.$claims", $der, openssl_pkey_get_private($keys['private_pem']), OPENSSL_ALGO_SHA256)) {
        throw new RuntimeException('Nepodařilo se podepsat VAPID');
    }
    return 'vapid t=' . "$head.$claims." . b64url(der_to_jose($der)) . ', k=' . $keys['public'];
}

/**
 * Zašifruje zprávu pro zařízení (RFC 8291, aes128gcm, jeden záznam).
 * $salt a $serverKey jen pro testy, jinak náhodné.
 */
function push_encrypt(string $payload, string $uaPublicB64, string $authB64, ?string $salt = null, $serverKey = null): string
{
    $uaPublic = b64url_decode($uaPublicB64);
    $auth = b64url_decode($authB64);
    if (strlen($auth) !== 16) {
        throw new HttpError(400, 'Neplatný klíč zařízení (auth)');
    }
    $serverKey ??= openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
    $asPublic = ec_public_raw($serverKey);
    $shared = openssl_pkey_derive(ec_public_from_raw($uaPublic), $serverKey, 32);
    if ($shared === false) {
        throw new RuntimeException('ECDH selhalo: ' . openssl_error_string());
    }
    $salt ??= random_bytes(16);
    $ikm = hash_hkdf('sha256', $shared, 32, "WebPush: info\0" . $uaPublic . $asPublic, $auth);
    $cek = hash_hkdf('sha256', $ikm, 16, "Content-Encoding: aes128gcm\0", $salt);
    $nonce = hash_hkdf('sha256', $ikm, 12, "Content-Encoding: nonce\0", $salt);
    $cipher = openssl_encrypt($payload . "\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
    if ($cipher === false) {
        throw new RuntimeException('Šifrování selhalo');
    }
    return $salt . pack('N', 4096) . chr(strlen($asPublic)) . $asPublic . $cipher . $tag;
}

/** Odešle zprávu jednomu zařízení. Vrací HTTP kód push služby (201 = doručeno, 404/410 = zařízení už neexistuje). */
function push_send(array $sub, array $message, int $ttl = 86400): array
{
    $body = push_encrypt((string) json_encode($message, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $sub['p256dh'], $sub['auth']);
    $ch = curl_init($sub['endpoint']);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,  // při výpadku sítě / DNS na hostingu nečekat dlouho
        CURLOPT_TIMEOUT => 10,
        CURLOPT_HTTPHEADER => [
            'Authorization: ' . vapid_header($sub['endpoint'], vapid_keys()),
            'Content-Encoding: aes128gcm',
            'Content-Type: application/octet-stream',
            "TTL: $ttl",
            'Urgency: high',
        ],
        CURLOPT_POSTFIELDS => $body,
    ]);
    $resp = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['code' => $code, 'body' => $resp === false ? $err : substr((string) $resp, 0, 300)];
}

/** Pošle zprávu na všechna přihlášená zařízení; neplatná zařízení smaže. */
function push_to_all(array $message): array
{
    $res = [];
    foreach (q_all('SELECT * FROM onese_push_subs') as $s) {
        $r = push_send($s, $message);
        if ($r['code'] >= 200 && $r['code'] < 300) {
            q('UPDATE onese_push_subs SET last_ok = ?, last_error = NULL WHERE id = ?', [now_utc(), $s['id']]);
        } elseif ($r['code'] === 404 || $r['code'] === 410) {
            q('DELETE FROM onese_push_subs WHERE id = ?', [$s['id']]);
        } else {
            q('UPDATE onese_push_subs SET last_error = ? WHERE id = ?', [mb_substr($r['code'] . ' ' . $r['body'], 0, 300), $s['id']]);
        }
        $res[] = ['id' => (int) $s['id'], 'code' => $r['code']] + ($r['code'] >= 300 || $r['code'] === 0 ? ['error' => $r['body']] : []);
    }
    return $res;
}

function push_subscribe(array $in): void
{
    $endpoint = $in['endpoint'] ?? null;
    $p256dh = $in['keys']['p256dh'] ?? null;
    $auth = $in['keys']['auth'] ?? null;
    if (!is_string($endpoint) || !preg_match('#^https://#', $endpoint) || !is_string($p256dh) || !is_string($auth)) {
        throw new HttpError(400, 'Neplatné přihlášení k upozorněním');
    }
    ec_public_from_raw(b64url_decode($p256dh));  // kontrola klíče
    q('INSERT INTO onese_push_subs (endpoint_hash, endpoint, p256dh, auth, ua) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE p256dh = VALUES(p256dh), auth = VALUES(auth), ua = VALUES(ua), last_error = NULL',
        [hash('sha256', $endpoint), $endpoint, $p256dh, $auth, mb_substr((string) ($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 200)]);
}

function push_unsubscribe(array $in): void
{
    if (is_string($in['endpoint'] ?? null)) {
        q('DELETE FROM onese_push_subs WHERE endpoint_hash = ?', [hash('sha256', $in['endpoint'])]);
    }
}

function push_devices(): int
{
    return (int) q_one('SELECT COUNT(*) AS n FROM onese_push_subs')['n'];
}

// ------------------------------------------------------------------ připomínka

const REMINDER_DEFAULT = ['enabled' => true, 'hour' => 20];

function reminder_settings(): array
{
    $r = json_decode((string) kv_get('reminder'), true);
    return is_array($r) ? array_merge(REMINDER_DEFAULT, array_intersect_key($r, REMINDER_DEFAULT)) : REMINDER_DEFAULT;
}

function reminder_save(array $in): array
{
    $r = reminder_settings();
    if (array_key_exists('enabled', $in)) {
        $r['enabled'] = (bool) $in['enabled'];
    }
    if (array_key_exists('hour', $in)) {
        $h = $in['hour'];
        if (!is_int($h) || $h < 6 || $h > 23) {
            throw new HttpError(400, 'Hodina připomínky musí být 6–23');
        }
        $r['hour'] = $h;
    }
    kv_set('reminder', json_encode($r));
    return $r;
}

/** Projekty, kterým dnes chybí vteřina. */
function projects_missing_today(string $today): array
{
    return array_column(q_all('SELECT p.name FROM onese_projects p WHERE p.deleted_at IS NULL AND NOT EXISTS
        (SELECT 1 FROM onese_clips c WHERE c.project_id = p.id AND c.day = ? AND c.deleted_at IS NULL) ORDER BY p.sort_order, p.id', [$today]), 'name');
}

/** Text připomínky: „Dnes ještě chybí vteřina pro Aničku a Báru.“ */
function reminder_text(array $names): string
{
    if (count($names) > 1) {
        $last = array_pop($names);
        return 'Dnes ještě chybí vteřina: ' . implode(', ', $names) . ' a ' . $last;
    }
    return 'Dnes ještě chybí vteřina: ' . $names[0];
}

/**
 * Plánovač (cron na WEDOS 1× za hodinu, lokálně každou minutu): po nastavené hodině jednou denně pošle připomínku,
 * pokud některému projektu chybí dnešní vteřina. $now jen pro testy.
 */
function run_reminder(?DateTimeImmutable $now = null): array
{
    $now ??= new DateTimeImmutable('now', new DateTimeZone(tz()));
    $today = $now->format('Y-m-d');
    $r = reminder_settings();
    kv_set('cron_last', json_encode(['at' => gmdate('c')]));
    if (!$r['enabled'] || (int) $now->format('G') < $r['hour'] || kv_get('reminder_sent') === $today) {
        return ['sent' => false, 'reason' => !$r['enabled'] ? 'vypnuto' : (kv_get('reminder_sent') === $today ? 'už posláno' : 'ještě není čas')];
    }
    kv_set('reminder_sent', $today);  // jen jednou za den, i když se nepovede (nic neopakovat dokola)
    $missing = projects_missing_today($today);
    if (!$missing) {
        return ['sent' => false, 'reason' => 'všechno natočeno'];
    }
    $res = push_to_all(['title' => '1se', 'body' => reminder_text($missing), 'tag' => 'reminder', 'url' => './#/']);
    return ['sent' => true, 'missing' => $missing, 'results' => $res];
}
