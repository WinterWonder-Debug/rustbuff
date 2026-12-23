<?php
// Serves the simulator page when the site is opened as /ge/.
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: public, max-age=300');
readfile(__DIR__ . '/index.html');
