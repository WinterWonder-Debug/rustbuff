<?php
// Price relay for the GE Flipper simulator.
// Fetches live Old School RuneScape prices from the OSRS Wiki API and caches them
// for a short time on the server. The wiki asks clients to send a clear
// User-Agent and to poll no more than about once per minute.
//
// GET prices.php?type=mapping|latest|1h
// GET prices.php?type=timeseries&id=<item id>&lookback=24h
// GET prices.php?type=icon&file=<icon file name>   (item icon, cached from the wiki)
declare(strict_types=1);

const GE_API = 'https://prices.runescape.wiki/api/v2/osrs';
const GE_ICON_API = 'https://oldschool.runescape.wiki/images/';
const GE_AGENT = 'winterwonder-ge-flipper/1.0 (https://winterwonder.pro/ge/; price relay)';
const GE_CACHE_DIR = 'ww-ge-flipper';
const GE_LOOKBACKS = ['6h', '24h', '7d', '30d', '6m', '1y'];
const GE_ICON_TTL = 7 * 86400;
const GE_ICON_MAX_BYTES = 2097152;

function ge_out(array $payload, int $code, int $maxAge, bool $gzip): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: ' . ($maxAge > 0 ? 'public, max-age=' . $maxAge : 'no-store'));
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($body === false) {
        $body = '{"error":"Could not encode the prices."}';
    }
    if ($gzip && function_exists('gzencode') && strlen($body) > 512) {
        $packed = gzencode($body, 5);
        if ($packed !== false) {
            header('Content-Encoding: gzip');
            echo $packed;
            return;
        }
    }
    echo $body;
}

function ge_accepts_gzip(): bool
{
    $accept = $_SERVER['HTTP_ACCEPT_ENCODING'] ?? '';
    return is_string($accept) && stripos($accept, 'gzip') !== false;
}

function ge_cache_dir(): string
{
    $dir = rtrim(sys_get_temp_dir(), '/\\') . DIRECTORY_SEPARATOR . GE_CACHE_DIR;
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

/* Fetch a URL. Returns [body, contentType] or null. */
function ge_fetch_raw(string $url, string $accept, int $timeout = 12, int $maxBytes = 0): ?array
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_USERAGENT => GE_AGENT,
            CURLOPT_HTTPHEADER => ['Accept: ' . $accept],
        ]);
        if ($maxBytes > 0) {
            curl_setopt($ch, CURLOPT_MAXFILESIZE, $maxBytes);
        }
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
        curl_close($ch);
        if (is_string($body) && $code >= 200 && $code < 300 && $body !== '' && ($maxBytes <= 0 || strlen($body) <= $maxBytes)) {
            return [$body, $type];
        }
        return null;
    }
    if (!ini_get('allow_url_fopen')) {
        return null;
    }
    $ctx = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => $timeout,
            'header' => "User-Agent: " . GE_AGENT . "\r\nAccept: " . $accept . "\r\n",
            'ignore_errors' => true,
        ],
    ]);
    $body = @file_get_contents($url, false, $ctx, 0, $maxBytes > 0 ? $maxBytes : 8388608);
    if (!is_string($body) || $body === '') {
        return null;
    }
    $type = '';
    foreach ((array)($http_response_header ?? []) as $line) {
        if (is_string($line) && stripos($line, 'content-type:') === 0) {
            $type = trim(substr($line, 13));
        }
    }
    return [$body, $type];
}

function ge_fetch(string $url): ?string
{
    $res = ge_fetch_raw($url, 'application/json');
    return $res === null ? null : $res[0];
}

/* Returns the raw JSON string for a cache key, or null on failure. */
function ge_upstream(string $key, string $path, int $ttl): ?string
{
    $dir = ge_cache_dir();
    $file = $dir . DIRECTORY_SEPARATOR . $key . '.json';
    $now = time();
    if (is_file($file) && ($now - (int)@filemtime($file)) < $ttl) {
        $cached = @file_get_contents($file);
        if (is_string($cached) && $cached !== '') {
            return $cached;
        }
    }
    $body = ge_fetch(GE_API . $path);
    if ($body !== null) {
        $check = json_decode($body, true);
        if (is_array($check)) {
            @file_put_contents($file, $body, LOCK_EX);
            return $body;
        }
    }
    // Upstream failed: a stale copy is better than no prices.
    if (is_file($file)) {
        $stale = @file_get_contents($file);
        if (is_string($stale) && $stale !== '') {
            header('X-Ge-Cache: stale');
            return $stale;
        }
    }
    return null;
}

/* ---------- item icon proxy ---------- */

function ge_icon_out(?string $body, string $type, bool $stale): void
{
    if ($body === null) {
        http_response_code(404);
        header('Content-Type: image/gif');
        header('Cache-Control: public, max-age=300');
        echo base64_decode('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');
        return;
    }
    http_response_code(200);
    header('Content-Type: ' . $type);
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: public, max-age=' . ($stale ? 3600 : GE_ICON_TTL));
    echo $body;
}

function ge_handle_icon(): void
{
    $file = isset($_GET['file']) && is_string($_GET['file']) ? $_GET['file'] : '';
    if (!preg_match('/^[A-Za-z0-9 _.,\'()&!+%-]{1,120}\.(png|jpg|jpeg|gif|svg|webp)$/i', $file) || strpos($file, '..') !== false) {
        ge_icon_out(null, 'image/gif', false);
        return;
    }
    $dir = ge_cache_dir() . DIRECTORY_SEPARATOR . 'icons';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    $key = md5(strtolower($file));
    $bin = $dir . DIRECTORY_SEPARATOR . $key . '.bin';
    $meta = $dir . DIRECTORY_SEPARATOR . $key . '.type';
    $now = time();
    if (is_file($bin) && is_file($meta) && ($now - (int)@filemtime($bin)) < GE_ICON_TTL) {
        $body = @file_get_contents($bin);
        $type = @file_get_contents($meta);
        if (is_string($body) && $body !== '' && is_string($type) && $type !== '') {
            header('X-Ge-Cache: hit');
            ge_icon_out($body, $type, false);
            return;
        }
    }
    $url = GE_ICON_API . rawurlencode(str_replace(' ', '_', $file));
    $res = ge_fetch_raw($url, 'image/png,image/*;q=0.8', 12, GE_ICON_MAX_BYTES);
    if ($res !== null) {
        $body = $res[0];
        $type = strtolower(trim(explode(';', $res[1])[0]));
        if (strpos($type, 'image/') !== 0) {
            $type = 'image/png'; // the wiki serves PNG icons; some runtimes do not report the type
        }
        if ($type === 'image/svg+xml') {
            header('Content-Security-Policy: default-src \'none\'');
        }
        @file_put_contents($bin, $body, LOCK_EX);
        @file_put_contents($meta, $type, LOCK_EX);
        ge_icon_out($body, $type, false);
        return;
    }
    // Wiki failed: use a stale cached icon if there is one.
    if (is_file($bin) && is_file($meta)) {
        $body = @file_get_contents($bin);
        $type = @file_get_contents($meta);
        if (is_string($body) && $body !== '' && is_string($type) && $type !== '') {
            header('X-Ge-Cache: stale');
            ge_icon_out($body, $type, true);
            return;
        }
    }
    ge_icon_out(null, 'image/gif', false);
}

header('X-Content-Type-Options: nosniff');
header('Access-Control-Allow-Origin: *');
header('Vary: Accept-Encoding');

$type = isset($_GET['type']) && is_string($_GET['type']) ? $_GET['type'] : 'latest';
$gzip = ge_accepts_gzip();

if ($type === 'icon') {
    ge_handle_icon();
    exit;
}

$ttl = 30;
$path = '';
$key = '';

if ($type === 'mapping') {
    $ttl = 86400;
    $path = '/mapping';
    $key = 'mapping';
} elseif ($type === 'latest') {
    $ttl = 30;
    $path = '/latest';
    $key = 'latest';
} elseif ($type === '1h') {
    $ttl = 120;
    $path = '/1h';
    $key = '1h';
} elseif ($type === '5m') {
    $ttl = 60;
    $path = '/5m';
    $key = '5m';
} elseif ($type === 'timeseries') {
    $id = isset($_GET['id']) && is_string($_GET['id']) ? $_GET['id'] : '';
    $lookback = isset($_GET['lookback']) && is_string($_GET['lookback']) ? $_GET['lookback'] : '24h';
    if (!preg_match('/^[0-9]{1,7}$/', $id)) {
        ge_out(['error' => 'Item id must be a number.'], 400, 0, $gzip);
        exit;
    }
    if (!in_array($lookback, GE_LOOKBACKS, true)) {
        $lookback = '24h';
    }
    $ttl = 300;
    $path = '/timeseries?lookback=' . rawurlencode($lookback) . '&id=' . rawurlencode($id);
    $key = 'ts-' . $lookback . '-' . $id;
} else {
    ge_out(['error' => 'Unknown price type.'], 400, 0, $gzip);
    exit;
}

$raw = ge_upstream($key, $path, $ttl);
if ($raw === null) {
    ge_out(['error' => 'Live prices are not available right now. Try again in a minute.'], 502, 0, $gzip);
    exit;
}

http_response_code(200);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: public, max-age=' . $ttl);
if ($gzip && function_exists('gzencode') && strlen($raw) > 512) {
    $packed = gzencode($raw, 5);
    if ($packed !== false) {
        header('Content-Encoding: gzip');
        echo $packed;
        exit;
    }
}
echo $raw;
