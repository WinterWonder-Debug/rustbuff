/*
 * End-to-end check for Locked PiP in a real Chrome window (Playwright Chromium).
 *
 * Run from locked-pip/:
 *   npx playwright-core install chromium
 *   npm test
 *
 * This test needs a desktop session because it opens a real always-on-top PiP
 * window and uses real mouse input. It downloads one small CC-BY sample video
 * (Sintel trailer, W3C) into tests/.tmp on the first run.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extensionPath = path.resolve(__dirname, '..');
const tmpDir = path.join(__dirname, '.tmp');
const videoPath = path.join(tmpDir, 'trailer.mp4');
const videoUrl = 'https://media.w3.org/2010/05/sintel/trailer.mp4';

const TEST_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <link rel="icon" href="data:,">
  <title>Locked PiP test page</title>
  <style>
    body { margin: 24px; font: 16px/1.4 sans-serif; background: #20242c; color: #f2f4f8; }
    video { display: block; width: 640px; max-width: 100%; aspect-ratio: 16 / 9; background: #000; }
  </style>
</head>
<body>
  <h1>Locked PiP test page</h1>
  <video id="video" src="trailer.mp4" controls muted playsinline></video>
  <script>
    const video = document.getElementById('video');
    video.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(video.duration) && video.duration > 30) {
        video.currentTime = 25;
      }
      video.play().catch(() => {});
    });
  </script>
</body>
</html>
`;

async function ensureFixture() {
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'index.html'), TEST_PAGE, 'utf8');
  if (!fs.existsSync(videoPath) || fs.statSync(videoPath).size < 100000) {
    console.log('Downloading sample video...');
    const response = await fetch(videoUrl);
    if (!response.ok) {
      throw new Error(`Could not download sample video: HTTP ${response.status}`);
    }
    fs.writeFileSync(videoPath, Buffer.from(await response.arrayBuffer()));
  }
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname === '/trailer.mp4') {
        const size = fs.statSync(videoPath).size;
        const range = request.headers.range;
        if (range) {
          const match = /bytes=(\d*)-(\d*)/.exec(range);
          let start = match && match[1] ? Number(match[1]) : 0;
          let end = match && match[2] ? Number(match[2]) : size - 1;
          start = Math.max(0, Math.min(start, size - 1));
          end = Math.max(start, Math.min(end, size - 1));
          response.writeHead(206, {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': end - start + 1,
            'Cache-Control': 'no-store'
          });
          fs.createReadStream(videoPath, { start, end }).pipe(response);
        } else {
          response.writeHead(200, {
            'Content-Type': 'video/mp4',
            'Accept-Ranges': 'bytes',
            'Content-Length': size,
            'Cache-Control': 'no-store'
          });
          fs.createReadStream(videoPath).pipe(response);
        }
        return;
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(TEST_PAGE);
        return;
      }
      response.writeHead(404, { 'Content-Type': 'text/plain' });
      response.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, timeoutMs, label) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      const value = await check();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(80);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

async function findPipPage(context) {
  return waitFor(async () => {
    for (const candidate of context.pages()) {
      if (candidate.isClosed()) {
        continue;
      }
      try {
        if ((await candidate.title()) === 'Locked PiP') {
          return candidate;
        }
      } catch (_error) {
        // The page may be closing.
      }
    }
    return null;
  }, 6000, 'the PiP page');
}

async function getPipBounds(sw) {
  return sw.evaluate(async () => {
    const windows = await chrome.windows.getAll();
    const pip = windows.find((win) => win.alwaysOnTop);
    return pip ? {
      id: pip.id,
      left: pip.left,
      top: pip.top,
      width: pip.width,
      height: pip.height,
      alwaysOnTop: pip.alwaysOnTop,
      focused: pip.focused
    } : null;
  });
}

async function getOpenerTabId(sw) {
  return sw.evaluate(async () => {
    const windows = await chrome.windows.getAll({ populate: true });
    const normal = windows.find((win) => !win.alwaysOnTop && win.tabs && win.tabs.length > 0);
    return normal ? normal.tabs[0].id : null;
  });
}

async function clickToolbar(sw) {
  const tabId = await getOpenerTabId(sw);
  assert.ok(tabId, 'opener tab id');
  await sw.evaluate(async (id) => {
    await chrome.tabs.sendMessage(id, { type: 'locked-pip-action' });
  }, tabId);
}

async function videoState(pipPage) {
  return pipPage.evaluate(() => {
    const video = document.querySelector('video');
    return {
      paused: video.paused,
      ended: video.ended,
      currentTime: video.currentTime,
      duration: video.duration
    };
  });
}

async function waitForPaused(pipPage, paused) {
  await pipPage.waitForFunction((expected) => {
    const video = document.querySelector('video');
    return Boolean(video) && video.paused === expected;
  }, paused, { timeout: 3000 });
}

await ensureFixture();
const server = await startServer();
const port = server.address().port;
const testUrl = `http://127.0.0.1:${port}/`;
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locked-pip-e2e-'));

let context = null;
const pageErrors = [];

try {
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: false,
    viewport: null,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-position=30,30',
      '--window-size=1100,800'
    ]
  });

  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  }
  assert.match(sw.url(), /^chrome-extension:\/\/[a-p]{32}\/background\.js$/, 'extension service worker loaded');

  const page = context.pages()[0] || await context.newPage();
  page.on('pageerror', (error) => pageErrors.push(`opener: ${error.message}`));
  context.on('page', (newPage) => {
    newPage.on('pageerror', (error) => pageErrors.push(`page: ${error.message}`));
  });

  await page.goto(testUrl);
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return video &&
      video.readyState >= 2 &&
      !video.paused &&
      Number.isFinite(video.duration) &&
      video.duration > 30 &&
      video.currentTime > 20;
  }, null, { timeout: 15000 });

  // --- Open with Alt+P on the page -----------------------------------------
  await page.bringToFront();
  await page.keyboard.press('Alt+P');
  const pipPage = await findPipPage(context);

  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && Boolean(document.querySelector('.lp-shield')) && Boolean(document.querySelector('.lp-controls'));
  });

  const opened = await pipPage.evaluate(() => {
    const video = document.querySelector('video');
    const play = document.querySelector('.lp-btn-play');
    const videoStyle = getComputedStyle(video);
    const rootStyle = getComputedStyle(document.getElementById('lp-root'));
    const controlsStyle = getComputedStyle(document.querySelector('.lp-controls'));
    return {
      inner: [innerWidth, innerHeight],
      videoPaused: video.paused,
      videoControls: video.controls,
      disablePictureInPicture: video.disablePictureInPicture,
      bodyText: document.body.innerText.replace(/\s+/g, ' ').trim(),
      playLabel: play.getAttribute('aria-label'),
      videoRadius: videoStyle.borderRadius,
      objectFit: videoStyle.objectFit,
      rootRadius: rootStyle.borderRadius,
      controlsOpacity: parseFloat(controlsStyle.opacity),
      controlsPosition: controlsStyle.position,
      closeLabel: document.querySelector('.lp-close').getAttribute('aria-label'),
      closeOpacity: parseFloat(getComputedStyle(document.querySelector('.lp-close')).opacity),
      hasBar: Boolean(document.querySelector('.lp-bar')),
      videoAspect: video.videoWidth / video.videoHeight,
      innerAspect: innerWidth / innerHeight
    };
  });
  assert.ok(
    opened.inner[0] >= 478 && opened.inner[0] <= 484 &&
      opened.inner[1] >= 268 && opened.inner[1] <= 273,
    `opens near the planned 16:9 size (${opened.inner.join('x')})`
  );
  assert.equal(opened.videoPaused, false, 'video keeps playing after the move');
  assert.equal(opened.videoControls, false, 'native video controls are hidden');
  assert.equal(opened.disablePictureInPicture, true, 'nested native PiP is disabled');
  assert.doesNotMatch(opened.bodyText, /LOCKED/);
  assert.match(opened.bodyText, /10 10/);
  assert.equal(opened.playLabel, 'Pause');
  assert.equal(opened.hasBar, false, 'no control bar is shown');
  assert.equal(opened.videoRadius, '16px', 'video has rounded corners');
  assert.equal(opened.rootRadius, '16px', 'player has rounded corners');
  assert.equal(opened.objectFit, 'cover', 'video fills its box with no black borders');
  assert.ok(
    Math.abs(opened.innerAspect - opened.videoAspect) < 0.01,
    `window aspect matches the video aspect (${opened.innerAspect} vs ${opened.videoAspect})`
  );
  assert.equal(opened.controlsOpacity, 0, 'controls are hidden when not moused over');
  assert.equal(opened.controlsPosition, 'absolute', 'controls sit over the video');
  assert.equal(opened.closeLabel, 'Close player', 'the top-right X close button exists');
  assert.equal(opened.closeOpacity, 0, 'the close X is hidden when not moused over');

  const openerAfterOpen = await page.evaluate(() => ({
    hasPip: Boolean(documentPictureInPicture.window),
    videosInPage: document.querySelectorAll('video').length
  }));
  assert.equal(openerAfterOpen.hasPip, true, 'documentPictureInPicture.window is set');
  assert.equal(openerAfterOpen.videosInPage, 0, 'video moved out of the page');

  const initialBounds = await getPipBounds(sw);
  assert.ok(initialBounds, 'PiP window is listed by chrome.windows.getAll');
  assert.equal(initialBounds.alwaysOnTop, true, 'PiP window is always on top');
  assert.ok(
    initialBounds.width >= 494 && initialBounds.width <= 498,
    `outer width is about 496 (${initialBounds.width})`
  );
  assert.ok(
    initialBounds.height >= 310 && initialBounds.height <= 314,
    `outer height is about 312 (${initialBounds.height})`
  );
  const frameWidth = initialBounds.width - opened.inner[0];
  const frameHeight = initialBounds.height - opened.inner[1];

  await pipPage.screenshot({ path: path.join(tmpDir, 'pip-final.png') });

  // --- Controls fade in on hover and fade out when the mouse leaves --------
  await pipPage.locator('.lp-stage').hover({ position: { x: 120, y: 100 } });
  await pipPage.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector('.lp-controls')).opacity) > 0.9 &&
      parseFloat(getComputedStyle(document.querySelector('.lp-close')).opacity) > 0.9,
    null,
    { timeout: 2000 }
  );
  await pipPage.screenshot({ path: path.join(tmpDir, 'pip-hover.png') });
  await pipPage.mouse.move(-60, -60);
  await pipPage.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector('.lp-controls')).opacity) < 0.1 &&
      parseFloat(getComputedStyle(document.querySelector('.lp-close')).opacity) < 0.1,
    null,
    { timeout: 2000 }
  );
  await pipPage.screenshot({ path: path.join(tmpDir, 'pip-final.png') });

  // --- Plain click on the video area is blocked ----------------------------
  const beforeClick = await videoState(pipPage);
  await pipPage.locator('.lp-shield').click({ position: { x: 130, y: 90 } });
  await pipPage.waitForFunction(() => {
    const hint = document.querySelector('.lp-hint');
    return hint && hint.classList.contains('lp-show') && hint.textContent.includes('Locked');
  });
  await sleep(250);
  const afterClick = await videoState(pipPage);
  assert.equal(afterClick.paused, false, 'a plain click does not pause');
  assert.ok(afterClick.currentTime >= beforeClick.currentTime, 'playback keeps moving after a plain click');
  assert.equal((await getPipBounds(sw)).left, initialBounds.left, 'a plain click does not move the window');

  // --- Play / pause button --------------------------------------------------
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, true);
  await pipPage.waitForFunction(() => document.querySelector('.lp-btn-play').getAttribute('aria-label') === 'Play');
  const pausedAt = await videoState(pipPage);
  await sleep(250);
  const stillPausedAt = await videoState(pipPage);
  assert.ok(Math.abs(stillPausedAt.currentTime - pausedAt.currentTime) < 0.05, 'paused video stays still');

  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, false);
  await pipPage.waitForFunction(() => document.querySelector('.lp-btn-play').getAttribute('aria-label') === 'Pause');
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, true);

  // --- Rewind 10 / forward 10 ----------------------------------------------
  await pipPage.evaluate(() => {
    document.querySelector('video').currentTime = 25;
  });
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Math.abs(video.currentTime - 25) < 0.6;
  });

  await pipPage.locator('.lp-controls .lp-btn').nth(0).click();
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Math.abs(video.currentTime - 15) < 0.8;
  });
  assert.ok(Math.abs((await videoState(pipPage)).currentTime - 15) < 0.8, 'rewind moves back 10 seconds');

  await pipPage.locator('.lp-controls .lp-btn').nth(2).click();
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Math.abs(video.currentTime - 25) < 0.8;
  });
  assert.ok(Math.abs((await videoState(pipPage)).currentTime - 25) < 0.8, 'forward moves ahead 10 seconds');

  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, false);

  // --- The video ends; page overlays and page DOM changes cannot freeze it --
  // Sites (for example YouTube) append an end-screen overlay next to the
  // video and may move the video's parent. The player must stay usable.
  const endVideo = async () => {
    await pipPage.evaluate(() => {
      const video = document.querySelector('video');
      video.currentTime = video.duration - 0.35;
      return video.play();
    });
    await pipPage.waitForFunction(() => document.querySelector('video').ended, null, { timeout: 5000 });
  };
  await endVideo();
  assert.equal((await videoState(pipPage)).ended, true, 'video reaches its end');
  await pipPage.waitForFunction(() => document.querySelector('.lp-btn-play').getAttribute('aria-label') === 'Play');

  // The opener page acts on the video's parent, as a site player would.
  await page.evaluate(() => {
    const pipDoc = documentPictureInPicture.window.document;
    const video = pipDoc.querySelector('video');
    const overlay = pipDoc.createElement('div');
    overlay.id = 'site-end-screen';
    overlay.style.cssText =
      'position:absolute;inset:0;z-index:99999;background:#000;pointer-events:auto;';
    video.parentElement.appendChild(overlay);
    const stray = pipDoc.createElement('div');
    stray.id = 'site-stray';
    pipDoc.querySelector('.lp-stage').appendChild(stray);
  });
  await pipPage.waitForFunction(
    () => !document.getElementById('site-end-screen') &&
      !document.getElementById('site-stray') &&
      Boolean(document.querySelector('.lp-video-box > video')),
    null,
    { timeout: 2000 }
  );

  // If the site removes the video's parent, the video comes back into the PiP.
  await page.evaluate(() => {
    const pipDoc = documentPictureInPicture.window.document;
    pipDoc.querySelector('.lp-video-box').remove();
  });
  await pipPage.waitForFunction(
    () => Boolean(document.querySelector('.lp-video-box > video')),
    null,
    { timeout: 2000 }
  );

  // Rewind works on the ended video.
  const endDuration = (await videoState(pipPage)).duration;
  await pipPage.locator('.lp-controls .lp-btn').nth(0).click();
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return !video.ended && Math.abs(video.currentTime - (video.duration - 10)) < 0.8;
  }, null, { timeout: 2500 });
  assert.ok(Math.abs((await videoState(pipPage)).currentTime - (endDuration - 10)) < 0.8, 'rewind works after the video ends');

  // Play on an ended video restarts playback instead of staying frozen.
  await endVideo();
  await pipPage.locator('.lp-btn-play').click();
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return !video.paused && !video.ended;
  }, null, { timeout: 3000 });
  assert.equal((await videoState(pipPage)).paused, false, 'play restarts an ended video');
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, true);
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, false);
  await pipPage.evaluate(() => {
    document.querySelector('video').currentTime = 25;
  });
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Math.abs(video.currentTime - 25) < 0.8 && !video.paused;
  }, null, { timeout: 3000 });

  // --- The site reloads the same video (for example a quality switch) --------
  await page.evaluate(() => {
    const video = documentPictureInPicture.window.document.querySelector('video');
    video.load();
  });
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.readyState >= 1 && !video.error &&
      Boolean(document.querySelector('.lp-shield')) && Boolean(document.querySelector('.lp-controls'));
  }, null, { timeout: 5000 });
  assert.equal(pipPage.isClosed(), false, 'player stays open after a site reload of the video');
  await waitForPaused(pipPage, false);
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, true);
  await pipPage.locator('.lp-btn-play').click();
  await waitForPaused(pipPage, false);
  const afterReload = await videoState(pipPage);
  assert.equal(afterReload.paused, false, 'play works after a site reload of the video');
  assert.ok(afterReload.duration > 30, 'reloaded video has its full duration');

  // --- The site swaps in a new video element and drops the old one -----------
  await page.evaluate(() => {
    const pipDoc = documentPictureInPicture.window.document;
    const old = pipDoc.querySelector('video');
    if (old) {
      old.pause();
    }
    const next = document.createElement('video');
    next.id = 'replacement-video';
    next.src = 'trailer.mp4';
    next.muted = true;
    next.playsInline = true;
    next.controls = true;
    document.body.appendChild(next);
    next.play().catch(() => {});
    if (old) {
      old.remove();
    }
  });
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.id === 'replacement-video' &&
      Boolean(document.querySelector('.lp-video-box > #replacement-video')) &&
      Boolean(document.querySelector('.lp-shield')) && Boolean(document.querySelector('.lp-controls'));
  }, null, { timeout: 6000 });
  await pipPage.waitForFunction(() => {
    const video = document.querySelector('video');
    return !video.paused && video.readyState >= 2;
  }, null, { timeout: 5000 });
  assert.equal(
    await pipPage.locator('.lp-btn-play').getAttribute('aria-label'),
    'Pause',
    'swapped video plays in the player'
  );

  // --- Alt+click on the close X or a button never presses it ----------------
  const hoverToShowControls = async () => {
    await pipPage.locator('.lp-stage').hover({ position: { x: 120, y: 100 } });
    await pipPage.waitForFunction(
      () => parseFloat(getComputedStyle(document.querySelector('.lp-close')).opacity) > 0.9 &&
        parseFloat(getComputedStyle(document.querySelector('.lp-controls')).opacity) > 0.9,
      null,
      { timeout: 2000 }
    );
  };
  const altClickAt = async (x, y) => {
    await pipPage.keyboard.down('Alt');
    await pipPage.mouse.move(x, y);
    await pipPage.mouse.down();
    await sleep(90);
    await pipPage.mouse.up();
    await pipPage.keyboard.up('Alt');
    await sleep(400);
  };

  await hoverToShowControls();
  let closeBox = await pipPage.locator('.lp-close').boundingBox();
  assert.ok(closeBox, 'close button has a bounding box');
  await altClickAt(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2);
  assert.equal(pipPage.isClosed(), false, 'Alt+click on the X does not close the window');
  assert.equal(
    await pipPage.evaluate(() => Boolean(document.querySelector('.lp-stage') && document.querySelector('.lp-close'))),
    true,
    'player stays open after Alt+click on the X'
  );

  await hoverToShowControls();
  const playBoxForAlt = await pipPage.locator('.lp-btn-play').boundingBox();
  assert.ok(playBoxForAlt, 'play button has a bounding box');
  const beforeAltPlay = await videoState(pipPage);
  await altClickAt(playBoxForAlt.x + playBoxForAlt.width / 2, playBoxForAlt.y + playBoxForAlt.height / 2);
  const afterAltPlay = await videoState(pipPage);
  assert.equal(afterAltPlay.paused, beforeAltPlay.paused, 'Alt+click on play does not toggle playback');
  assert.ok(afterAltPlay.currentTime >= beforeAltPlay.currentTime, 'playback keeps moving after Alt+click on play');
  if (afterAltPlay.paused) {
    await pipPage.locator('.lp-btn-play').click();
    await waitForPaused(pipPage, false);
  }

  // --- Plain drag on the video area does nothing ---------------------------
  let shieldBox = await pipPage.locator('.lp-shield').boundingBox();
  assert.ok(shieldBox, 'shield has a bounding box');
  let startX = shieldBox.x + shieldBox.width / 2;
  let startY = shieldBox.y + shieldBox.height / 2;
  let before = await getPipBounds(sw);
  await pipPage.mouse.move(startX, startY);
  await pipPage.mouse.down();
  await pipPage.mouse.move(startX + 45, startY + 30, { steps: 4 });
  await pipPage.mouse.up();
  await sleep(300);
  let after = await getPipBounds(sw);
  assert.equal(after.left, before.left, 'plain drag does not move the window horizontally');
  assert.equal(after.top, before.top, 'plain drag does not move the window vertically');
  await pipPage.waitForFunction(() => document.querySelector('.lp-hint').textContent.includes('hold Alt'));

  // --- Alt+drag on the video area moves the window -------------------------
  shieldBox = await pipPage.locator('.lp-shield').boundingBox();
  startX = shieldBox.x + shieldBox.width / 2;
  startY = shieldBox.y + shieldBox.height / 2;
  before = await getPipBounds(sw);
  await pipPage.keyboard.down('Alt');
  await pipPage.mouse.move(startX, startY);
  await pipPage.mouse.down();
  await pipPage.mouse.move(startX + 18, startY + 12, { steps: 3 });
  await pipPage.mouse.move(startX + 36, startY + 24, { steps: 4 });
  await pipPage.mouse.up();
  await pipPage.keyboard.up('Alt');
  await sleep(350);
  after = await getPipBounds(sw);
  assert.ok(after.left > before.left + 15, `Alt+drag moved the window right (${before.left} -> ${after.left})`);
  assert.ok(after.top > before.top + 8, `Alt+drag moved the window down (${before.top} -> ${after.top})`);
  assert.equal(after.width, before.width, 'Alt+drag does not resize the window');
  assert.equal(after.height, before.height, 'Alt+drag does not resize the window');
  assert.equal(after.alwaysOnTop, true, 'window stays always on top after moving');

  // --- There is no resize grip button; corners resize instead ---------------
  assert.equal(await pipPage.locator('.lp-grip').count(), 0, 'the old bottom-right resize button is gone');
  assert.equal(await pipPage.locator('.lp-corner').count(), 4, 'the four corner marks exist');

  // Helper: drag a stage corner (CSS px inside the stage) with or without Alt.
  await pipPage.evaluate(() => {
    window.__lpLastDown = null;
    document.addEventListener('pointerdown', (event) => {
      window.__lpLastDown = { sx: event.screenX, sy: event.screenY, cx: event.clientX, cy: event.clientY };
    }, true);
  });
  const dragCorner = async (corner, dx, dy, withAlt) => {
    const box = await pipPage.locator('.lp-stage').boundingBox();
    assert.ok(box, 'stage has a bounding box');
    const inset = 10;
    const x = corner === 'tl' || corner === 'bl' ? box.x + inset : box.x + box.width - inset;
    const y = corner === 'tl' || corner === 'tr' ? box.y + inset : box.y + box.height - inset;
    const bounds0 = await getPipBounds(sw);
    if (withAlt) {
      await pipPage.keyboard.down('Alt');
    }
    await pipPage.mouse.move(x, y);
    await pipPage.mouse.down();
    // Playwright mouse positions are relative to the window viewport. When a
    // left or top corner is dragged the window moves, so aim at a fixed screen
    // point and subtract the window's current screen origin at each step.
    const down = await pipPage.evaluate(() => window.__lpLastDown);
    assert.ok(down, 'pointerdown screen position');
    const originX = down.sx - down.cx;
    const originY = down.sy - down.cy;
    const aimAt = async (step) => {
      const now = await getPipBounds(sw);
      const shiftX = now.left - bounds0.left;
      const shiftY = now.top - bounds0.top;
      const screenX = down.sx + dx * step;
      const screenY = down.sy + dy * step;
      await pipPage.mouse.move(screenX - (originX + shiftX), screenY - (originY + shiftY));
    };
    for (const step of [0.5, 1]) {
      await aimAt(step);
      await sleep(120);
    }
    // Re-aim at the same screen point with the moved window before release,
    // so the release event carries the same screen position.
    await aimAt(1);
    await sleep(120);
    await pipPage.mouse.up();
    if (withAlt) {
      await pipPage.keyboard.up('Alt');
    }
    await sleep(350);
    return getPipBounds(sw);
  };

  // Plain drag from a corner does nothing (the video is locked).
  before = await getPipBounds(sw);
  after = await dragCorner('br', 50, 35, false);
  assert.equal(after.width, before.width, 'plain corner drag does not resize width');
  assert.equal(after.height, before.height, 'plain corner drag does not resize height');
  assert.equal(after.left, before.left, 'plain corner drag does not move the window');
  assert.equal(after.top, before.top, 'plain corner drag does not move the window');

  // --- Alt+drag on the bottom-right corner resizes, top-left stays put ------
  before = await getPipBounds(sw);
  after = await dragCorner('br', 70, 44, true);
  assert.ok(
    after.width >= before.width + 60 && after.width <= before.width + 90,
    `Alt+resize on the bottom-right corner widened the window (${before.width} -> ${after.width})`
  );
  assert.ok(
    after.height >= before.height + 39 && after.height <= before.height + 49,
    `Alt+resize on the bottom-right corner made the window taller by about 44px (${before.height} -> ${after.height})`
  );
  assert.equal(after.left, before.left, 'bottom-right resize keeps the left edge');
  assert.equal(after.top, before.top, 'bottom-right resize keeps the top edge');
  assert.equal(after.alwaysOnTop, true, 'window stays always on top after resizing');
  let resizedInner = await pipPage.evaluate(() => [innerWidth, innerHeight]);
  assert.ok(
    Math.abs(resizedInner[0] - (after.width - frameWidth)) <= 2 &&
      Math.abs(resizedInner[1] - (after.height - frameHeight)) <= 2,
    `content reflows to the new window size (${resizedInner.join('x')} in ${after.width}x${after.height})`
  );
  const resizedAspect = await pipPage.evaluate(() => {
    const video = document.querySelector('video');
    return [innerWidth / innerHeight, video.videoWidth / video.videoHeight];
  });
  assert.ok(
    Math.abs(resizedAspect[0] - resizedAspect[1]) < 0.01,
    `Alt+resize keeps the video aspect ratio (${resizedAspect[0]} vs ${resizedAspect[1]})`
  );
  await pipPage.screenshot({ path: path.join(tmpDir, 'pip-resized.png') });

  // --- Alt+drag on the top-left corner resizes, bottom-right stays put -------
  before = await getPipBounds(sw);
  after = await dragCorner('tl', -50, -28, true);
  assert.ok(
    after.width >= before.width + 30 && after.width <= before.width + 70,
    `Alt+resize on the top-left corner changed the width (${before.width} -> ${after.width})`
  );
  assert.ok(after.height > before.height + 15, 'top-left resize made the window taller');
  assert.ok(after.left < before.left - 20, 'top-left resize moved the left edge left');
  assert.ok(after.top < before.top - 8, 'top-left resize moved the top edge up');
  assert.equal(
    after.left + after.width,
    before.left + before.width,
    'top-left resize keeps the right edge in place'
  );
  assert.equal(
    after.top + after.height,
    before.top + before.height,
    'top-left resize keeps the bottom edge in place'
  );
  resizedInner = await pipPage.evaluate(() => [innerWidth, innerHeight]);
  assert.ok(
    Math.abs(resizedInner[0] - (after.width - frameWidth)) <= 2 &&
      Math.abs(resizedInner[1] - (after.height - frameHeight)) <= 2,
    `content reflows after the top-left resize (${resizedInner.join('x')} in ${after.width}x${after.height})`
  );

  // --- Alt+drag on the top-right corner resizes, bottom-left stays put ------
  before = await getPipBounds(sw);
  after = await dragCorner('tr', 44, -30, true);
  assert.ok(after.width > before.width + 25, 'top-right resize changed the width');
  assert.ok(after.height > before.height + 12, 'top-right resize made the window taller');
  assert.equal(after.left, before.left, 'top-right resize keeps the left edge');
  assert.ok(after.top < before.top - 8, 'top-right resize moved the top edge up');
  assert.equal(
    after.top + after.height,
    before.top + before.height,
    'top-right resize keeps the bottom edge in place'
  );

  // --- Alt+drag on the bottom-left corner resizes, top-right stays put -------
  before = await getPipBounds(sw);
  after = await dragCorner('bl', -44, 28, true);
  assert.ok(after.width > before.width + 25, 'bottom-left resize changed the width');
  assert.ok(after.height > before.height + 12, 'bottom-left resize made the window taller');
  assert.ok(after.left < before.left - 20, 'bottom-left resize moved the left edge left');
  assert.equal(after.top, before.top, 'bottom-left resize keeps the top edge');
  assert.equal(
    after.left + after.width,
    before.left + before.width,
    'bottom-left resize keeps the right edge in place'
  );
  const cornerRatio = await pipPage.evaluate(() => {
    const video = document.querySelector('video');
    return [innerWidth / innerHeight, video.videoWidth / video.videoHeight];
  });
  assert.ok(
    Math.abs(cornerRatio[0] - cornerRatio[1]) < 0.01,
    `every corner resize keeps the video aspect ratio (${cornerRatio[0]} vs ${cornerRatio[1]})`
  );

  // --- A non-uniform window resize is corrected back to the video aspect --
  const warpBefore = await getPipBounds(sw);
  await sw.evaluate(async () => {
    const windows = await chrome.windows.getAll();
    const pip = windows.find((win) => win.alwaysOnTop);
    await chrome.windows.update(pip.id, { width: pip.width + 140 });
  });
  await waitFor(async () => {
    const bounds = await getPipBounds(sw);
    if (!bounds || bounds.width < warpBefore.width + 120) {
      return false;
    }
    const ratio = await pipPage.evaluate(() => {
      const video = document.querySelector('video');
      return [innerWidth / innerHeight, video.videoWidth / video.videoHeight];
    });
    return Math.abs(ratio[0] - ratio[1]) < 0.02;
  }, 3000, 'the window shape to return to the video aspect ratio');
  const warpAfter = await getPipBounds(sw);
  assert.ok(warpAfter.width >= warpBefore.width + 120, 'the widened window keeps its new width');
  assert.ok(warpAfter.height > warpBefore.height + 60, 'height follows to keep the video aspect ratio');

  // --- Toolbar click closes the PiP and restores the page video ------------
  await clickToolbar(sw);
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.isConnected && !documentPictureInPicture.window;
  }, null, { timeout: 5000 });
  const restored = await page.evaluate(() => {
    const video = document.querySelector('video');
    return {
      controls: video.controls,
      disablePictureInPicture: video.disablePictureInPicture,
      parentTag: video.parentElement.tagName,
      src: video.getAttribute('src'),
      shadowHost: Boolean(document.getElementById('locked-pip-launcher-host'))
    };
  });
  assert.equal(restored.controls, true, 'site controls come back');
  assert.equal(restored.disablePictureInPicture, false, 'site native PiP setting comes back');
  assert.equal(restored.parentTag, 'BODY', 'video returns to its original parent');
  assert.equal(restored.src, 'trailer.mp4');
  const leftoverPipPages = (await Promise.all(context.pages().map(async (p) => {
    try { return (await p.title()) === 'Locked PiP'; } catch (_error) { return false; }
  }))).some(Boolean);
  // The PiP page may still be tearing down for a few milliseconds.
  if (leftoverPipPages) {
    await waitFor(async () => {
      for (const p of context.pages()) {
        try { if ((await p.title()) === 'Locked PiP') return false; } catch (_error) { /* closing */ }
      }
      return true;
    }, 3000, 'the PiP window to leave the page list');
  }

  // --- Toolbar click shows the launcher; its button opens the PiP ----------
  await clickToolbar(sw);
  await page.waitForFunction(() => {
    const host = document.getElementById('locked-pip-launcher-host');
    const panel = host && host.shadowRoot && host.shadowRoot.querySelector('.lp-panel');
    return Boolean(panel && panel.classList.contains('lp-show'));
  }, null, { timeout: 3000 });
  const launcher = await page.evaluate(() => {
    const root = document.getElementById('locked-pip-launcher-host').shadowRoot;
    return {
      text: root.querySelector('.lp-panel').innerText.replace(/\s+/g, ' ').trim(),
      openHidden: root.querySelector('.lp-open').hidden
    };
  });
  assert.match(launcher.text, /Locked Picture-in-Picture v\d+\.\d+\.\d+/);
  assert.match(launcher.text, /Open PiP/);
  assert.equal(launcher.openHidden, false, 'Open PiP button is enabled');

  await page.locator('#locked-pip-launcher-host .lp-open').click();
  const pipPage2 = await findPipPage(context);
  await pipPage2.waitForFunction(() => Boolean(document.querySelector('video')) && Boolean(document.querySelector('.lp-controls')));
  const bounds2 = await getPipBounds(sw);
  assert.ok(bounds2 && bounds2.alwaysOnTop, 'second PiP window is always on top');
  assert.ok(
    bounds2.width >= 478 && bounds2.width <= 500 &&
      bounds2.height >= 268 && bounds2.height <= 314,
    `second PiP opens near the planned size again (${bounds2.width}x${bounds2.height})`
  );
  assert.equal((await videoState(pipPage2)).paused, false, 'video is playing in the second PiP');

  // --- The X over the video closes the player and restores the page video --
  await pipPage2.locator('.lp-stage').hover({ position: { x: 110, y: 90 } });
  await pipPage2.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector('.lp-close')).opacity) > 0.9,
    null,
    { timeout: 2000 }
  );
  await pipPage2.locator('.lp-close').click();
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.isConnected && !documentPictureInPicture.window;
  }, null, { timeout: 5000 });
  const restoredByX = await page.evaluate(() => {
    const video = document.querySelector('video');
    return {
      controls: video.controls,
      disablePictureInPicture: video.disablePictureInPicture,
      parentTag: video.parentElement.tagName
    };
  });
  assert.equal(restoredByX.controls, true, 'site controls come back after the X close');
  assert.equal(restoredByX.disablePictureInPicture, false, 'site native PiP setting comes back after the X close');
  assert.equal(restoredByX.parentTag, 'BODY', 'video returns to its page after the X close');

  // --- Reopen, then close the native window (the title-bar X) --------------
  await page.bringToFront();
  await page.keyboard.press('Alt+P');
  const pipPage3 = await findPipPage(context);
  await pipPage3.waitForFunction(() => Boolean(document.querySelector('video')) && Boolean(document.querySelector('.lp-controls')));
  await sleep(200);
  await sw.evaluate(async () => {
    const windows = await chrome.windows.getAll();
    const pip = windows.find((win) => win.alwaysOnTop);
    await chrome.windows.remove(pip.id);
  });
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.isConnected && video.controls && !documentPictureInPicture.window;
  }, null, { timeout: 5000 });
  assert.equal(await page.locator('#locked-pip-launcher-host').count(), 1, 'launcher host stays hidden on the page');
  const launcherStillOpen = await page.evaluate(() => {
    const host = document.getElementById('locked-pip-launcher-host');
    const panel = host && host.shadowRoot && host.shadowRoot.querySelector('.lp-panel');
    return Boolean(panel && panel.classList.contains('lp-show'));
  });
  assert.equal(launcherStillOpen, false, 'launcher is not shown after a native close');

  // --- A video that fails in the locked player falls back to Chrome's PiP --
  await page.bringToFront();
  await page.keyboard.press('Alt+P');
  const pipPage4 = await findPipPage(context);
  await pipPage4.waitForFunction(() => Boolean(document.querySelector('video')) && Boolean(document.querySelector('.lp-controls')));
  await pipPage4.evaluate(() => document.querySelector('video').dispatchEvent(new Event('error')));
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    const host = document.getElementById('locked-pip-launcher-host');
    const panel = host && host.shadowRoot && host.shadowRoot.querySelector('.lp-panel');
    return Boolean(video) && video.isConnected && !documentPictureInPicture.window &&
      Boolean(panel && panel.classList.contains('lp-show') && panel.classList.contains('lp-error'));
  }, null, { timeout: 5000 });
  const fallback = await page.evaluate(() => {
    const root = document.getElementById('locked-pip-launcher-host').shadowRoot;
    return {
      videoConnected: document.querySelector('video').isConnected,
      controls: document.querySelector('video').controls,
      text: root.querySelector('.lp-panel').innerText.replace(/\s+/g, ' ').trim(),
      button: root.querySelector('.lp-open').textContent,
      openHidden: root.querySelector('.lp-open').hidden
    };
  });
  assert.equal(fallback.videoConnected, true, 'failed video is back on the page');
  assert.equal(fallback.controls, true, 'site controls come back after a playback error');
  assert.match(fallback.text, /cannot move to the locked player/, 'fallback explains why');
  assert.equal(fallback.button, 'Use Chrome PiP', 'fallback button names Chrome PiP');
  assert.equal(fallback.openHidden, false, 'fallback button is shown');

  await page.locator('#locked-pip-launcher-host .lp-open').click();
  await page.waitForFunction(
    () => document.pictureInPictureElement === document.querySelector('video'),
    null,
    { timeout: 5000 }
  );
  const nativePip = await page.evaluate(() => ({
    video: document.querySelector('video') === document.pictureInPictureElement,
    launcherShown: document.getElementById('locked-pip-launcher-host').shadowRoot.querySelector('.lp-panel').classList.contains('lp-show')
  }));
  assert.equal(nativePip.video, true, 'fallback opens a native PiP window for the video');
  assert.equal(nativePip.launcherShown, false, 'launcher closes after Chrome PiP opens');
  await page.evaluate(() => document.exitPictureInPicture());
  await page.waitForFunction(() => !document.pictureInPictureElement, null, { timeout: 5000 });

  // --- A site that clears the video and gives nothing back closes the player -
  await page.bringToFront();
  await page.keyboard.press('Alt+P');
  const pipPage5 = await findPipPage(context);
  await pipPage5.waitForFunction(() => Boolean(document.querySelector('video')) && Boolean(document.querySelector('.lp-controls')));
  await page.evaluate(() => {
    const video = documentPictureInPicture.window.document.querySelector('video');
    video.removeAttribute('src');
    video.load();
  });
  await page.waitForFunction(() => {
    const host = document.getElementById('locked-pip-launcher-host');
    const panel = host && host.shadowRoot && host.shadowRoot.querySelector('.lp-panel');
    return !documentPictureInPicture.window &&
      Boolean(panel && panel.classList.contains('lp-show')) &&
      /removed or reloaded the video/.test(panel.innerText);
  }, null, { timeout: 7000 });
  assert.equal(
    await page.evaluate(() => Boolean(document.querySelector('video')) && document.querySelector('video').isConnected),
    true,
    'video goes back to the page when the player closes for a removed video'
  );

  // --- The video goes back to the page when its old parent is gone ----------
  await page.bringToFront();
  await page.evaluate(() => {
    const video = document.querySelector('video');
    const holder = document.createElement('div');
    holder.id = 'old-player';
    if (video) {
      holder.appendChild(video);
    }
    document.body.appendChild(holder);
  });
  await page.keyboard.press('Alt+P');
  const pipPage6 = await findPipPage(context);
  await pipPage6.waitForFunction(() => Boolean(document.querySelector('video')) && Boolean(document.querySelector('.lp-controls')));
  await page.evaluate(() => {
    document.getElementById('old-player').remove();
  });
  await clickToolbar(sw);
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return Boolean(video) && video.isConnected && !documentPictureInPicture.window;
  }, null, { timeout: 5000 });
  const fallbackParent = await page.evaluate(() => {
    const video = document.querySelector('video');
    return {
      parentTag: video.parentElement.tagName,
      controls: video.controls
    };
  });
  assert.equal(fallbackParent.parentTag, 'BODY', 'video goes back to the page body when its old parent is gone');
  assert.equal(fallbackParent.controls, true, 'site controls come back after the fallback restore');
  assert.equal(await page.locator('#old-player').count(), 0, 'the removed old parent stays removed');

  await page.waitForTimeout(300);
  assert.deepEqual(pageErrors, [], 'no page errors in the opener or PiP documents');

  console.log('e2e tests passed');
} finally {
  if (context) {
    await context.close().catch(() => {});
  }
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
