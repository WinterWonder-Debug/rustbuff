<?php
// Public JSON API for Droid Tycoon player bases: publish, search, view and remove.
declare(strict_types=1);

date_default_timezone_set('UTC');
require_once __DIR__ . '/../serverside/db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const DT_MAX_STATE_BYTES = 262144;

function dt_out(array $data, int $code = 200): never
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function dt_username(string $raw): string
{
    return strtolower(trim($raw));
}

// mbstring is optional in some PHP builds: fall back to plain byte functions.
function dt_strlen(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s) : strlen($s);
}
function dt_strtolower(string $s): string
{
    return function_exists('mb_strtolower') ? mb_strtolower($s) : strtolower($s);
}
function dt_substr(string $s, int $start, int $len): string
{
    return function_exists('mb_substr') ? mb_substr($s, $start, $len) : substr($s, $start, $len);
}

function dt_valid_username(string $u): bool
{
    return (bool)preg_match('/^[a-z0-9_.-]{3,20}$/', $u);
}

function dt_body(): array
{
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '' || strlen($raw) > DT_MAX_STATE_BYTES + 16384) {
        dt_out(['error' => 'The request is empty or too large.'], 413);
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        dt_out(['error' => 'Invalid JSON body.'], 400);
    }
    return $data;
}

function dt_summary(array $raw): array
{
    return [
        'income'     => round(max(0, (float)($raw['income'] ?? 0)), 2),
        'multiplier' => round(max(0, (float)($raw['multiplier'] ?? 1)), 2),
        'hive'       => round(max(0, (float)($raw['hive'] ?? 1)), 2),
        'filled'     => max(0, min(99, (int)($raw['filled'] ?? 0))),
        'types'      => max(0, min(9999, (int)($raw['types'] ?? 0))),
        'copies'     => max(0, min(99999, (int)($raw['copies'] ?? 0))),
        'path'       => max(1, min(6, (int)($raw['path'] ?? 1))),
        'rebirth'    => max(0, min(50, (int)($raw['rebirth'] ?? 0))),
        'prestige'   => max(0, min(9999, (int)($raw['prestige'] ?? 0))),
    ];
}

try {
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    $action = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : '';

    if ($method === 'GET' && $action === 'search') {
        $q = trim((string)($_GET['q'] ?? ''));
        if (dt_strlen($q) < 2) {
            dt_out(['results' => []]);
        }
        if (dt_strlen($q) > 40) {
            $q = dt_substr($q, 0, 40);
        }
        $lower = dt_strtolower($q);
        $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $lower) . '%';
        $stmt = $pdo->prepare(
            "SELECT username, display_name, summary_json, DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%sZ') AS updated_at
             FROM dt_profiles
             WHERE username LIKE ? OR LOWER(display_name) LIKE ?
             ORDER BY (username = ?) DESC, updated_at DESC
             LIMIT 20"
        );
        $stmt->execute([$like, $like, $lower]);
        $results = [];
        foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
            $summary = json_decode((string)$row['summary_json'], true);
            $results[] = [
                'username'     => $row['username'],
                'display_name' => $row['display_name'],
                'updated_at'   => $row['updated_at'],
                'summary'      => is_array($summary) ? dt_summary($summary) : dt_summary([]),
            ];
        }
        dt_out(['results' => $results]);
    }

    if ($method === 'GET' && $action === 'profile') {
        $username = dt_username((string)($_GET['username'] ?? ''));
        if (!dt_valid_username($username)) {
            dt_out(['error' => 'Invalid username.'], 400);
        }
        $stmt = $pdo->prepare(
            "SELECT username, display_name, state_json, summary_json, DATE_FORMAT(updated_at, '%Y-%m-%dT%H:%i:%sZ') AS updated_at
             FROM dt_profiles WHERE username = ?"
        );
        $stmt->execute([$username]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            dt_out(['error' => 'No published base uses that username.'], 404);
        }
        // Decode as objects, not arrays, so empty maps such as droidex:{} stay JSON objects.
        $state = json_decode((string)$row['state_json'], false);
        $summary = json_decode((string)$row['summary_json'], true);
        dt_out([
            'username'     => $row['username'],
            'display_name' => $row['display_name'],
            'updated_at'   => $row['updated_at'],
            'state'        => ($state instanceof stdClass) ? $state : null,
            'summary'      => is_array($summary) ? dt_summary($summary) : dt_summary([]),
        ]);
    }

    if ($method === 'POST' && $action === 'publish') {
        $data = dt_body();
        $username = dt_username((string)($data['username'] ?? ''));
        if (!dt_valid_username($username)) {
            dt_out(['error' => 'Username needs 3-20 letters, digits, dot, dash or underscore.'], 422);
        }
        $state = $data['state'] ?? null;
        if (!is_array($state) || !is_array($state['profile'] ?? null) || !is_array($state['inventory'] ?? null) || !is_array($state['layout'] ?? null)) {
            dt_out(['error' => 'Base data is missing or incomplete.'], 422);
        }
        // json_decode turns empty JSON objects into [], and json_encode would send them
        // back as arrays. Restore objects for the fields the planner expects as maps.
        foreach (['inventory', 'droidex', 'scourgedex'] as $mapField) {
            if (isset($state[$mapField]) && is_array($state[$mapField]) && count($state[$mapField]) === 0) {
                $state[$mapField] = new stdClass();
            }
        }
        if (isset($state['layout']['protocols']) && is_array($state['layout']['protocols']) && count($state['layout']['protocols']) === 0) {
            $state['layout']['protocols'] = new stdClass();
        }
        $stateJson = json_encode($state, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($stateJson === false) {
            dt_out(['error' => 'Base data could not be saved.'], 422);
        }
        if (strlen($stateJson) > DT_MAX_STATE_BYTES) {
            dt_out(['error' => 'Base data is too large to publish.'], 413);
        }
        $displayName = trim((string)($state['profile']['name'] ?? ''));
        $displayName = dt_substr($displayName === '' ? $username : $displayName, 0, 28);
        $summaryJson = json_encode(dt_summary(is_array($data['summary'] ?? null) ? $data['summary'] : []), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $key = is_string($data['key'] ?? null) ? $data['key'] : '';
        if ($key !== '' && !preg_match('/^[a-f0-9]{32,64}$/', $key)) {
            $key = '';
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare('SELECT edit_hash FROM dt_profiles WHERE username = ? FOR UPDATE');
            $stmt->execute([$username]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($row) {
                if ($key === '' || !hash_equals((string)$row['edit_hash'], hash('sha256', $key))) {
                    $pdo->rollBack();
                    dt_out(['error' => 'That username is already taken. Pick another username, or use the browser that published it.', 'code' => 'taken'], 409);
                }
                $stmt = $pdo->prepare('UPDATE dt_profiles SET display_name = ?, state_json = ?, summary_json = ?, updated_at = NOW() WHERE username = ?');
                $stmt->execute([$displayName, $stateJson, $summaryJson, $username]);
                $issued = $key;
            } else {
                $issued = bin2hex(random_bytes(16));
                try {
                    $stmt = $pdo->prepare('INSERT INTO dt_profiles (username, display_name, state_json, summary_json, edit_hash) VALUES (?, ?, ?, ?, ?)');
                    $stmt->execute([$username, $displayName, $stateJson, $summaryJson, hash('sha256', $issued)]);
                } catch (PDOException $e) {
                    // Another request claimed the same username between SELECT and INSERT.
                    if ($e->getCode() !== '23000') {
                        throw $e;
                    }
                    $pdo->rollBack();
                    dt_out(['error' => 'That username is already taken. Pick another username, or use the browser that published it.', 'code' => 'taken'], 409);
                }
            }
            $pdo->commit();
        } catch (Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
        dt_out(['ok' => true, 'username' => $username, 'key' => $issued, 'updated_at' => gmdate('c')]);
    }

    if ($method === 'POST' && $action === 'unpublish') {
        $data = dt_body();
        $username = dt_username((string)($data['username'] ?? ''));
        $key = is_string($data['key'] ?? null) ? $data['key'] : '';
        if (!dt_valid_username($username)) {
            dt_out(['error' => 'Invalid username.'], 400);
        }
        $stmt = $pdo->prepare('SELECT edit_hash FROM dt_profiles WHERE username = ?');
        $stmt->execute([$username]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            dt_out(['error' => 'No published base uses that username.'], 404);
        }
        if ($key === '' || !hash_equals((string)$row['edit_hash'], hash('sha256', $key))) {
            dt_out(['error' => 'Only the browser that published this base can remove it.'], 403);
        }
        $stmt = $pdo->prepare('DELETE FROM dt_profiles WHERE username = ?');
        $stmt->execute([$username]);
        dt_out(['ok' => true]);
    }

    dt_out(['error' => 'Unknown action.'], 400);
} catch (Throwable $e) {
    error_log('Droid Tycoon player API error: ' . $e->getMessage());
    dt_out(['error' => 'Player bases are temporarily unavailable.'], 503);
}
