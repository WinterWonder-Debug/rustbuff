<?php
// Serves the tutorial page at /ge/tutorial.php so it always loads fresh.
// The old URL /ge/tutorial.html still works.
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache, must-revalidate');
readfile(__DIR__ . '/tutorial.html');
