<?php
// Serves the simulator page when the site is opened as /ge/.
// The page loads fresh, so a new deploy shows up at once.
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache, must-revalidate');
readfile(__DIR__ . '/index.html');
