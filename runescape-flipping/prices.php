<?php
// Price relay for the GE Flipper simulator.
// Fetches live Old School RuneScape prices from the OSRS Wiki API and caches them
// for a short time on the server. The wiki asks clients to send a clear
// User-Agent and to poll no more than about once per minute.
//
// GET prices.php?type=mapping|latest|1h
// GET prices.php?type=timeseries&id=<item id>&lookback=24h
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Access-Control-Allow-Origin: *');
header('Vary: Accept-Encoding');

const GE_API = 'https://prices.runescape.wiki/api/v2/osrs';
const GE_AGENT = 'winterwonder-ge-flipper/1.0 (https://winterwonder.pro/runescapeflipping/; price relay)';
const GE_CACHE_DIR = 'ww-ge-flipper';
const GE_LOOKBACKS = ['6h', '24h', '7d', '30d', '6m', '1y'];

function ge_out(array $payload, int $code, int $maxAge, bool $gzip): void
{
    http_response_code($code);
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

function ge_fetch(string $url): ?string
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_TIMEOUT => 12,
            CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_USERAGENT => GE_AGENT,
            CURLOPT_HTTPHEADER => ['Accept: application/json'],
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if (is_string($body) && $code >= 200 && $code < 300 && $body !== '') {
            return $body;
        }
        return null;
    }
    if (!ini_get('allow_url_fopen')) {
        return null;
    }
    $ctx = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => 12,
            'header' => "User-Agent: " . GE_AGENT . "\r\nAccept: application/json\r\n",
            'ignore_errors' => true,
        ],
    ]);
    $body = @file_get_contents($url, false, $ctx);
    if (is_string($body) && $body !== '' && strpos($body, '{') === 0) {
        return $body;
    }
    return null;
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

$gzip = ge_accepts_gzip();
$type = isset($_GET['type']) && is_string($_GET['type']) ? $_GET['type'] : 'latest';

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
