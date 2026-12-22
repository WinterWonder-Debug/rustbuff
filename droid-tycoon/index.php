<?php
// Serves the static Droid Tycoon page when the site is opened as /droidtycoon/.
header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: public, max-age=300');
readfile(__DIR__ . '/index.html');
