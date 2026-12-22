/*
 * Locked PiP content script.
 *
 * - Adds a small launcher panel on pages (toolbar click or Alt+P).
 * - Moves the best <video> on the page into a Document PiP window.
 * - Blocks plain pointer input on the video area.
 * - Lets Alt+left-drag move the window and Alt+left-drag on any corner resize it.
 * - Adds play/pause and +/-10 second buttons that work with a normal click.
 */
(() => {
  'use strict';

  // The toolbar click can inject this file again into a tab that was open
  // before the extension loaded. Do not register everything twice.
  if (globalThis.__lockedPipContentLoaded) {
    return;
  }
  globalThis.__lockedPipContentLoaded = true;

  const core = globalThis.LockedPipCore;
  if (!core) {
    return;
  }

  const LOCK_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="5" y="10.5" width="14" height="10" rx="2.5"></rect>' +
    '<path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"></path>' +
    '<circle cx="12" cy="15.5" r="1.2" fill="currentColor" stroke="none"></circle>' +
    '</svg>';

  const REWIND_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>' +
    '<path d="M3 3v5h5"></path>' +
    '</svg>';

  const FORWARD_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"></path>' +
    '<path d="M21 3v5h-5"></path>' +
    '</svg>';

  const PLAY_ICON =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M8 5.2v13.6L19 12z"></path>' +
    '</svg>';

  const PAUSE_ICON =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="6.5" y="5" width="4" height="14" rx="1.2"></rect>' +
    '<rect x="13.5" y="5" width="4" height="14" rx="1.2"></rect>' +
    '</svg>';

  const CLOSE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" aria-hidden="true">' +
    '<path d="M6 6l12 12"></path>' +
    '<path d="M18 6 6 18"></path>' +
    '</svg>';

  const LAUNCHER_CSS = `
    :host {
      all: initial;
      position: fixed !important;
      inset: 0 !important;
      display: block !important;
      z-index: 2147483647 !important;
      pointer-events: none !important;
    }
    .lp-panel,
    .lp-panel * {
      box-sizing: border-box;
    }
    .lp-panel {
      position: absolute;
      top: 20px;
      left: 50%;
      width: min(520px, calc(100vw - 24px));
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 10px 10px 14px;
      color: #f4f6fb;
      font: 13px/1.4 "Segoe UI", system-ui, -apple-system, sans-serif;
      background: #0f131c;
      border: 1px solid #2a3243;
      border-radius: 14px;
      box-shadow: 0 16px 44px rgba(0, 0, 0, .55);
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transform: translateX(-50%) translateY(-8px);
      transition: opacity .14s ease, transform .14s ease, visibility .14s;
    }
    .lp-panel.lp-show {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateX(-50%) translateY(0);
    }
    .lp-panel.lp-error {
      border-color: #7d4040;
    }
    .lp-badge-icon {
      flex: none;
      width: 34px;
      height: 34px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #f3c56b;
      background: #2b2418;
      border-radius: 10px;
    }
    .lp-panel.lp-error .lp-badge-icon {
      color: #ffb4b4;
      background: #3a1d1d;
    }
    .lp-badge-icon svg {
      width: 20px;
      height: 20px;
      display: block;
    }
    .lp-text {
      flex: 1 1 auto;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 1px;
      text-align: left;
    }
    .lp-text strong {
      color: #ffffff;
      font-size: 13px;
      font-weight: 700;
      line-height: 1.3;
    }
    .lp-message {
      color: #aeb8ca;
      font-size: 12px;
      line-height: 1.35;
    }
    .lp-open {
      flex: none;
      appearance: none;
      margin: 0;
      padding: 0 14px;
      height: 34px;
      border: 1px solid #4f7fdb;
      border-radius: 9px;
      background: #2d5fc4;
      color: #ffffff;
      font: 600 12px/1 "Segoe UI", system-ui, -apple-system, sans-serif;
      cursor: pointer;
      white-space: nowrap;
    }
    .lp-open:hover {
      background: #3b70dc;
    }
    .lp-open:active {
      background: #2752a8;
    }
    .lp-open:focus-visible,
    .lp-dismiss:focus-visible {
      outline: 2px solid #8ab4ff;
      outline-offset: 2px;
    }
    .lp-open[hidden] {
      display: none !important;
    }
    .lp-dismiss {
      flex: none;
      appearance: none;
      margin: 0;
      padding: 0;
      width: 28px;
      height: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid transparent;
      border-radius: 8px;
      background: transparent;
      color: #93a0b7;
      font: 400 19px/1 "Segoe UI", system-ui, sans-serif;
      cursor: pointer;
    }
    .lp-dismiss:hover {
      background: #1b2230;
      color: #ffffff;
    }
    @media (max-width: 420px) {
      .lp-panel {
        gap: 8px;
        padding-left: 10px;
      }
      .lp-badge-icon {
        display: none;
      }
    }
  `;

  const PIP_CSS = `
    * {
      box-sizing: border-box;
    }
    html,
    body {
      width: 100%;
      height: 100%;
      margin: 0 !important;
      padding: 0 !important;
      overflow: hidden;
      background: #000000 !important;
    }
    body {
      color: #f4f6fb;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      user-select: none;
      -webkit-user-select: none;
      cursor: default;
    }
    #lp-root {
      position: fixed;
      inset: 0;
      display: block;
      overflow: hidden;
      border-radius: 16px;
      background: #000000;
    }
    .lp-stage {
      position: absolute;
      inset: 0;
      overflow: hidden;
      border-radius: 16px;
      background: #000000;
    }
    .lp-video-box {
      position: absolute;
      inset: 0;
      z-index: 1;
      overflow: hidden;
      border-radius: 16px;
      background: #000000;
      pointer-events: none;
    }
    .lp-stage > video,
    .lp-video-box > video {
      position: absolute !important;
      inset: 0 !important;
      width: 100% !important;
      height: 100% !important;
      min-width: 0 !important;
      min-height: 0 !important;
      max-width: none !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 0 !important;
      border: 0 !important;
      border-radius: 16px !important;
      transform: none !important;
      opacity: 1 !important;
      visibility: visible !important;
      object-fit: cover !important;
      background: #000000 !important;
      pointer-events: none !important;
      z-index: 1 !important;
    }
    .lp-shield {
      position: absolute;
      inset: 0;
      z-index: 2;
      cursor: default;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
    }
    .lp-shield.lp-alt {
      cursor: grab;
    }
    .lp-shield.lp-dragging {
      cursor: grabbing;
    }
    .lp-hint {
      position: absolute;
      top: 10px;
      left: 50%;
      z-index: 7;
      max-width: calc(100% - 20px);
      padding: 6px 10px;
      overflow: hidden;
      color: #f4f6fb;
      font: 600 11px/1.25 "Segoe UI", system-ui, -apple-system, sans-serif;
      text-overflow: ellipsis;
      white-space: nowrap;
      background: rgba(10, 12, 18, .88);
      border: 1px solid #30394d;
      border-radius: 999px;
      box-shadow: 0 6px 20px rgba(0, 0, 0, .35);
      opacity: 0;
      pointer-events: none;
      transform: translate(-50%, -6px);
      transition: opacity .14s ease, transform .14s ease;
    }
    .lp-hint.lp-show {
      opacity: 1;
      transform: translate(-50%, 0);
    }
    .lp-controls {
      position: absolute;
      left: 50%;
      bottom: 12px;
      z-index: 4;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px;
      background: rgba(10, 13, 20, .72);
      border: 1px solid rgba(255, 255, 255, .12);
      border-radius: 999px;
      box-shadow: 0 6px 22px rgba(0, 0, 0, .45);
      -webkit-backdrop-filter: blur(10px);
      backdrop-filter: blur(10px);
      opacity: 0;
      pointer-events: none;
      transform: translateX(-50%);
      transition: opacity .18s ease;
    }
    .lp-stage:hover .lp-controls,
    .lp-controls:focus-within {
      opacity: 1;
      pointer-events: auto;
    }
    .lp-btn {
      appearance: none;
      height: 34px;
      min-width: 38px;
      margin: 0;
      padding: 0 10px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      color: #ffffff;
      font: 600 12px/1 "Segoe UI", system-ui, -apple-system, sans-serif;
      background: transparent;
      border: 1px solid transparent;
      border-radius: 999px;
      cursor: pointer;
      touch-action: manipulation;
      transition: background .12s ease, transform .06s ease;
    }
    .lp-btn:hover {
      background: rgba(255, 255, 255, .16);
    }
    .lp-btn:active {
      background: rgba(255, 255, 255, .26);
      transform: scale(.96);
    }
    .lp-btn:focus-visible {
      outline: 2px solid #7fb0ff;
      outline-offset: 1px;
    }
    .lp-btn svg {
      flex: none;
      width: 18px;
      height: 18px;
      display: block;
    }
    .lp-btn-play {
      min-width: 42px;
      padding: 0;
    }
    .lp-shield.lp-corner-tl,
    .lp-shield.lp-corner-br {
      cursor: nwse-resize;
    }
    .lp-shield.lp-corner-tr,
    .lp-shield.lp-corner-bl {
      cursor: nesw-resize;
    }
    .lp-corner {
      position: absolute;
      z-index: 3;
      width: 22px;
      height: 22px;
      pointer-events: none;
      opacity: 0;
      transition: opacity .14s ease;
      border: 0 solid rgba(255, 255, 255, .9);
    }
    .lp-corner-tl {
      top: 7px;
      left: 7px;
      border-top-width: 2px;
      border-left-width: 2px;
      border-top-left-radius: 9px;
    }
    .lp-corner-tr {
      top: 7px;
      right: 7px;
      border-top-width: 2px;
      border-right-width: 2px;
      border-top-right-radius: 9px;
    }
    .lp-corner-bl {
      bottom: 7px;
      left: 7px;
      border-bottom-width: 2px;
      border-left-width: 2px;
      border-bottom-left-radius: 9px;
    }
    .lp-corner-br {
      bottom: 7px;
      right: 7px;
      border-bottom-width: 2px;
      border-right-width: 2px;
      border-bottom-right-radius: 9px;
    }
    .lp-shield.lp-alt ~ .lp-corner {
      opacity: .9;
    }
    .lp-close {
      position: absolute;
      top: 10px;
      right: 10px;
      z-index: 5;
      appearance: none;
      width: 32px;
      height: 32px;
      margin: 0;
      padding: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      background: rgba(10, 13, 20, .62);
      border: 1px solid rgba(255, 255, 255, .16);
      border-radius: 999px;
      box-shadow: 0 4px 14px rgba(0, 0, 0, .4);
      -webkit-backdrop-filter: blur(8px);
      backdrop-filter: blur(8px);
      cursor: pointer;
      touch-action: manipulation;
      opacity: 0;
      pointer-events: none;
      transition: opacity .18s ease, background .12s ease, transform .06s ease;
    }
    .lp-stage:hover .lp-close,
    .lp-close:focus-within {
      opacity: 1;
      pointer-events: auto;
    }
    .lp-close:hover {
      background: rgba(160, 34, 34, .85);
    }
    .lp-close:active {
      transform: scale(.94);
    }
    .lp-close:focus-visible {
      outline: 2px solid #7fb0ff;
      outline-offset: 1px;
    }
    .lp-close svg {
      width: 18px;
      height: 18px;
      display: block;
    }
  `;

  let pipState = null;
  let opening = false;
  let launcherHost = null;
  let launcherPanel = null;
  let launcherRefs = null;
  let launcherTimer = 0;
  let launcherMessage = '';
  let launcherCanOpen = false;
  let launcherIsError = false;
  let launcherPrimary = null;
  let launcherOpenLabel = 'Open PiP';

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------

  function sendMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const error = chrome.runtime.lastError;
          if (error) {
            reject(new Error(error.message));
          } else {
            resolve(response);
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function getExtensionVersion() {
    try {
      return String((chrome.runtime.getManifest() || {}).version || '');
    } catch (_error) {
      return '';
    }
  }

  function makeElement(doc, tag, className, text) {
    const element = doc.createElement(tag);
    if (className) {
      element.className = className;
    }
    if (text !== undefined) {
      element.textContent = text;
    }
    return element;
  }

  function makeIconButton(doc, className, html, label, title) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = className;
    button.innerHTML = html;
    button.setAttribute('aria-label', label);
    button.title = title;
    return button;
  }

  function errorText(error) {
    if (error && error.name === 'NotAllowedError') {
      return 'Chrome did not allow the window to open. Click "Open PiP" on the page, or press Alt+P, and try again.';
    }
    if (error && error.name === 'NotSupportedError') {
      return 'This Chrome version cannot open the locked player. Update Chrome and try again.';
    }
    return 'Could not open the locked player: ' + String((error && error.message) || 'unknown error');
  }

  function extensionErrorText(error) {
    const text = String((error && error.message) || error || '');
    if (text.includes('Extension context invalidated') || text.includes('Receiving end does not exist')) {
      return 'The extension was reloaded. Refresh this page, then try again.';
    }
    return 'Could not reach the extension: ' + text;
  }

  // ---------------------------------------------------------------------------
  // Video discovery
  // ---------------------------------------------------------------------------

  function collectVideos() {
    const videos = [];
    const seen = new Set();

    function scan(root) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        if (node.tagName === 'VIDEO' && !seen.has(node)) {
          seen.add(node);
          videos.push(node);
        }
        if (node.shadowRoot) {
          scan(node.shadowRoot);
        }
        node = walker.nextNode();
      }
    }

    scan(document);
    return videos;
  }

  function scoreVideo(video) {
    let score = 0;
    let rect = { width: 0, height: 0 };

    try {
      rect = video.getBoundingClientRect();
      const style = getComputedStyle(video);
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        parseFloat(style.opacity || '1') > 0 &&
        rect.width >= 80 &&
        rect.height >= 45;
      score += visible ? 10000 : -100000;
    } catch (_error) {
      score -= 100000;
    }

    const playing = !video.paused && !video.ended;
    if (playing) {
      score += 50000;
    }
    if (video.readyState >= 2) {
      score += 5000;
    }
    if (Number.isFinite(video.duration) && video.duration > 0) {
      score += 2000;
    }
    if (video.currentTime > 0) {
      score += 3000;
    }
    score += Math.min((video.videoWidth || 0) * (video.videoHeight || 0), 4000000) / 1000;
    score += Math.min(rect.width * rect.height, 4000000) / 2000;
    if (video === document.pictureInPictureElement) {
      score += 40000;
    }
    return score;
  }

  function findBestVideo() {
    const videos = collectVideos();
    if (videos.length === 0) {
      return null;
    }
    let best = videos[0];
    let bestScore = scoreVideo(best);
    for (let i = 1; i < videos.length; i += 1) {
      const score = scoreVideo(videos[i]);
      if (score > bestScore) {
        best = videos[i];
        bestScore = score;
      }
    }
    return best;
  }

  function getVideoAspect(video) {
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      return video.videoWidth / video.videoHeight;
    }
    try {
      const rect = video.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return rect.width / rect.height;
      }
    } catch (_error) {
      // Use the default aspect ratio below.
    }
    return 16 / 9;
  }

  // ---------------------------------------------------------------------------
  // On-page launcher
  // ---------------------------------------------------------------------------

  function launcherParent() {
    return document.fullscreenElement || document.documentElement;
  }

  function ensureLauncher() {
    if (launcherHost && launcherHost.isConnected && launcherPanel && launcherRefs) {
      return;
    }

    launcherHost = document.createElement('div');
    launcherHost.id = 'locked-pip-launcher-host';

    const shadow = launcherHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = LAUNCHER_CSS;
    shadow.appendChild(style);

    const panel = makeElement(document, 'div', 'lp-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Locked Picture-in-Picture');

    const badge = makeElement(document, 'div', 'lp-badge-icon');
    badge.innerHTML = LOCK_ICON;

    const text = makeElement(document, 'div', 'lp-text');
    const version = getExtensionVersion();
    const title = makeElement(
      document,
      'strong',
      '',
      version ? 'Locked Picture-in-Picture v' + version : 'Locked Picture-in-Picture'
    );
    const message = makeElement(document, 'span', 'lp-message', '');
    text.append(title, message);

    const openButton = makeElement(document, 'button', 'lp-open', 'Open PiP');
    openButton.type = 'button';
    const dismissButton = makeElement(document, 'button', 'lp-dismiss', '\u00d7');
    dismissButton.type = 'button';
    dismissButton.setAttribute('aria-label', 'Close');

    openButton.addEventListener('click', () => {
      if (launcherPrimary) {
        const action = launcherPrimary;
        launcherPrimary = null;
        action();
      } else {
        openLockedPip();
      }
    });
    dismissButton.addEventListener('click', () => {
      hideLauncher();
    });

    panel.append(badge, text, openButton, dismissButton);
    shadow.appendChild(panel);
    launcherParent().appendChild(launcherHost);

    launcherPanel = panel;
    launcherRefs = { message, openButton, dismissButton };
    applyLauncherContent();
  }

  function applyLauncherContent() {
    if (!launcherPanel || !launcherRefs) {
      return;
    }
    launcherPanel.classList.toggle('lp-error', launcherIsError);
    launcherRefs.message.textContent = launcherMessage;
    launcherRefs.openButton.textContent = launcherOpenLabel;
    launcherRefs.openButton.hidden = !launcherCanOpen;
  }

  function showLauncher(message, canOpen, isError, primary, openLabel) {
    ensureLauncher();
    launcherMessage = message;
    launcherCanOpen = Boolean(canOpen);
    launcherIsError = Boolean(isError);
    launcherPrimary = typeof primary === 'function' ? primary : null;
    launcherOpenLabel = openLabel || 'Open PiP';
    applyLauncherContent();

    launcherPanel.classList.add('lp-show');
    clearTimeout(launcherTimer);
    // Prompts stay a little longer than errors. A fallback button gets more time
    // so the user can click it. All of them can be dismissed by hand.
    launcherTimer = setTimeout(hideLauncher, launcherPrimary ? 15000 : isError ? 7000 : 10000);
  }

  function hideLauncher() {
    clearTimeout(launcherTimer);
    launcherTimer = 0;
    if (launcherPanel) {
      launcherPanel.classList.remove('lp-show');
    }
  }

  function launcherIsVisible() {
    return Boolean(
      launcherHost &&
      launcherHost.isConnected &&
      launcherPanel &&
      launcherPanel.classList.contains('lp-show')
    );
  }

  // ---------------------------------------------------------------------------
  // PiP window
  // ---------------------------------------------------------------------------

  function closeLockedPip() {
    const state = pipState;
    if (!state) {
      return;
    }
    state.cleanup();
    try {
      state.win.close();
    } catch (_error) {
      // The window may already be closed.
    }
  }

  // Fallback for videos that cannot move to the locked player (for example
  // protected DRM streams). The page video is put back first, then the button
  // opens Chrome's own floating player. A button click is a user gesture, so
  // Chrome allows video.requestPictureInPicture() from it.
  async function openNativePip(video) {
    if (!video || !video.isConnected) {
      showLauncher('No video found on this page. Start a video, then try again.', false, true);
      return;
    }
    try {
      await video.requestPictureInPicture();
      hideLauncher();
    } catch (error) {
      showLauncher(
        'Chrome could not open its own floating player for this video: ' +
          String((error && error.message) || 'unknown error'),
        false,
        true
      );
    }
  }

  function showMoveFallback(video, reason) {
    showLauncher(
      (reason ? reason + ' ' : '') +
        "Some videos, such as protected streams, cannot move to the locked player. Use Chrome's own floating player for this video instead.",
      true,
      true,
      () => openNativePip(video),
      'Use Chrome PiP'
    );
  }

  async function openLockedPip() {
    if (pipState || opening) {
      return;
    }
    opening = true;
    try {
      await openLockedPipNow();
    } finally {
      opening = false;
    }
  }

  async function openLockedPipNow() {
    if (!('documentPictureInPicture' in window)) {
      showLauncher(
        'This Chrome version cannot open the locked player. Update Chrome to version 124 or newer.',
        false,
        true
      );
      return;
    }

    const video = findBestVideo();
    if (!video) {
      showLauncher('No video found on this page. Start a video, then try again.', false, true);
      return;
    }

    hideLauncher();

    let prepared;
    try {
      prepared = await sendMessage({ type: 'prepare-pip-window' });
      if (!prepared || !Array.isArray(prepared.windowIds)) {
        throw new Error('the background worker did not answer');
      }
    } catch (error) {
      showLauncher(extensionErrorText(error), false, true);
      return;
    }

    const size = core.fitInitialVideoBox(getVideoAspect(video));
    let pipWindow;
    try {
      pipWindow = await documentPictureInPicture.requestWindow({
        width: size.width,
        height: size.height,
        disallowReturnToOpener: true,
        preferInitialWindowPlacement: true
      });
    } catch (error) {
      showLauncher(errorText(error), false, true);
      return;
    }

    // Avoid a white flash while the window is being claimed and built.
    if (pipWindow.document && pipWindow.document.body) {
      pipWindow.document.body.style.background = '#080a0f';
    }

    let claimed = null;
    try {
      claimed = await sendMessage({
        type: 'claim-pip-window',
        existingIds: prepared.windowIds,
        frameWidth: Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth),
        frameHeight: Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight)
      });
    } catch (_error) {
      claimed = null;
    }

    // Chrome can ignore the requested width/height, or restore the size of the
    // last PiP window. Set the outer size once, now that we have the window id,
    // so the player opens at a predictable size.
    if (claimed && claimed.ok && typeof claimed.windowId === 'number') {
      try {
        const frameWidth = Math.max(0, pipWindow.outerWidth - pipWindow.innerWidth);
        const frameHeight = Math.max(0, pipWindow.outerHeight - pipWindow.innerHeight);
        const sized = await sendMessage({
          type: 'resize-pip-window',
          windowId: claimed.windowId,
          innerWidth: size.width,
          aspect: getVideoAspect(video),
          frameWidth,
          frameHeight
        });
        if (sized && sized.ok && sized.bounds) {
          claimed.bounds = sized.bounds;
        }
      } catch (_sizeError) {
        // The player still works at the browser-chosen size.
      }
    }

    try {
      setupLockedPip(pipWindow, video, claimed);
    } catch (error) {
      try {
        if (!pipWindow.closed) {
          pipWindow.close();
        }
      } catch (_closeError) {
        // Nothing more to do.
      }
      showMoveFallback(video, 'The locked player could not start: ' + String((error && error.message) || 'unknown error') + '.');
    }
  }

  function setupLockedPip(win, video, claimed, notice) {
    const doc = win.document;
    const pageDoc = document;

    doc.title = 'Locked PiP';
    const charset = doc.createElement('meta');
    charset.setAttribute('charset', 'utf-8');
    doc.head.appendChild(charset);
    const style = doc.createElement('style');
    style.textContent = PIP_CSS;
    doc.head.appendChild(style);
    doc.body.textContent = '';

    const windowId = claimed && claimed.ok && typeof claimed.windowId === 'number'
      ? claimed.windowId
      : null;

    // Build the player DOM before moving the video.
    const root = doc.createElement('div');
    root.id = 'lp-root';

    const stage = makeElement(doc, 'div', 'lp-stage');
    const videoBox = makeElement(doc, 'div', 'lp-video-box');
    const shield = makeElement(doc, 'div', 'lp-shield');
    shield.setAttribute('aria-label', 'Locked video area. Hold Alt and drag to move.');
    const hint = makeElement(doc, 'div', 'lp-hint');
    hint.setAttribute('aria-live', 'polite');

    const controls = makeElement(doc, 'div', 'lp-controls');
    const rewindButton = makeIconButton(
      doc,
      'lp-btn',
      REWIND_ICON + '<span aria-hidden="true">10</span>',
      'Rewind 10 seconds',
      'Rewind 10 seconds (Alt+Left)'
    );
    const playButton = makeIconButton(doc, 'lp-btn lp-btn-play', PLAY_ICON, 'Play', 'Play (Alt+Space)');
    const forwardButton = makeIconButton(
      doc,
      'lp-btn',
      '<span aria-hidden="true">10</span>' + FORWARD_ICON,
      'Fast forward 10 seconds',
      'Fast forward 10 seconds (Alt+Right)'
    );
    controls.append(rewindButton, playButton, forwardButton);

    const cornerMarks = ['tl', 'tr', 'bl', 'br'].map((name) =>
      makeElement(doc, 'div', 'lp-corner lp-corner-' + name)
    );

    const closeButton = makeIconButton(
      doc,
      'lp-close',
      CLOSE_ICON,
      'Close player',
      'Close player (Alt+P)'
    );

    stage.append(shield, ...cornerMarks, controls, closeButton, hint);
    root.append(stage);
    doc.body.appendChild(root);

    // Remember where the video came from.
    const originalParent = video.parentNode;
    if (!originalParent) {
      throw new Error('The video is no longer on the page.');
    }
    const originalControls = video.controls;
    const originalDisablePictureInPicture = video.disablePictureInPicture;
    // Remember the parent chain, so the video can still go back to the page
    // if the site later replaces the original parent.
    const originalAncestors = [];
    for (let node = originalParent; node && node !== pageDoc; node = node.parentNode) {
      originalAncestors.push(node);
    }
    const placeholder = pageDoc.createComment('locked-pip-placeholder');
    originalParent.insertBefore(placeholder, video);

    const enforceVideoLock = () => {
      if (video.controls) {
        video.controls = false;
      }
      if (!video.disablePictureInPicture) {
        video.disablePictureInPicture = true;
      }
    };
    const attributeObserver = new win.MutationObserver(enforceVideoLock);
    attributeObserver.observe(video, {
      attributes: true,
      attributeFilter: ['controls', 'disablepictureinpicture']
    });

    video.controls = false;
    video.disablePictureInPicture = true;
    try {
      videoBox.appendChild(video);
      stage.insertBefore(videoBox, shield);
    } catch (moveError) {
      // Put the video back so the caller can offer Chrome's own PiP.
      attributeObserver.disconnect();
      video.controls = originalControls;
      video.disablePictureInPicture = originalDisablePictureInPicture;
      if (placeholder.parentNode) {
        placeholder.parentNode.insertBefore(video, placeholder.nextSibling);
        placeholder.remove();
      }
      throw moveError;
    }

    // Page players (for example YouTube) append their own overlays next to
    // the video, such as the end screen when a video completes, or act on
    // video.parentElement. Keep the video inside its own box, put the box
    // back if the page moves or removes it, and remove any node the page
    // adds to the PiP document, so page overlays cannot cover the controls.
    let cleanedUp = false;
    const playerNodes = new Set([
      root,
      stage,
      videoBox,
      video,
      shield,
      controls,
      rewindButton,
      playButton,
      forwardButton,
      closeButton,
      hint,
      ...cornerMarks
    ]);
    const videoBoxObserver = new win.MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!playerNodes.has(node) && node.parentNode) {
            node.parentNode.removeChild(node);
          }
        }
        for (const node of record.removedNodes) {
          if (node === video || node === videoBox) {
            videoRemovedAt = Date.now();
          }
        }
      }
      if (video.parentNode !== videoBox) {
        videoBox.appendChild(video);
      }
      if (videoBox.parentNode !== stage) {
        stage.insertBefore(videoBox, shield);
      }
      // Drop the records made by our own fixes above.
      videoBoxObserver.takeRecords();
    });
    // Only watch the containers where page nodes can land. Do not watch the
    // buttons or the hint, because the player changes their child nodes.
    for (const container of [doc.body, root, stage, videoBox]) {
      videoBoxObserver.observe(container, { childList: true });
    }
    let gesture = null;
    let hintTimer = 0;
    let healthTimer = 0;
    let emptySince = 0;
    let videoRemovedAt = 0;
    let switchingVideo = false;
    let discardVideo = false;
    const HEALTH_INTERVAL_MS = 500;
    const EMPTY_GRACE_MS = 2000;

    function showHint(text, duration) {
      hint.textContent = text;
      hint.classList.add('lp-show');
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => hint.classList.remove('lp-show'), duration || 1500);
    }

    const CORNER_ZONE = 32;

    function cornerAt(event) {
      const box = shield.getBoundingClientRect();
      if (!box.width || !box.height) {
        return null;
      }
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      const nearLeft = x <= CORNER_ZONE;
      const nearRight = x >= box.width - CORNER_ZONE;
      const nearTop = y <= CORNER_ZONE;
      const nearBottom = y >= box.height - CORNER_ZONE;
      if (nearLeft && nearTop) {
        return 'tl';
      }
      if (nearRight && nearTop) {
        return 'tr';
      }
      if (nearLeft && nearBottom) {
        return 'bl';
      }
      if (nearRight && nearBottom) {
        return 'br';
      }
      return null;
    }

    function setCornerLook(corner) {
      shield.classList.toggle('lp-corner-tl', corner === 'tl');
      shield.classList.toggle('lp-corner-tr', corner === 'tr');
      shield.classList.toggle('lp-corner-bl', corner === 'bl');
      shield.classList.toggle('lp-corner-br', corner === 'br');
    }

    function setAltLook(on) {
      const active = Boolean(on) && windowId !== null;
      shield.classList.toggle('lp-alt', active);
      if (!active) {
        setCornerLook(null);
      }
    }

    function finishGesture() {
      if (!gesture) {
        return;
      }
      const active = gesture;
      gesture = null;
      if (active.raf) {
        try {
          win.cancelAnimationFrame(active.raf);
        } catch (_error) {
          // The window may be closing.
        }
      }
      try {
        if (active.target.hasPointerCapture(active.pointerId)) {
          active.target.releasePointerCapture(active.pointerId);
        }
      } catch (_error) {
        // Pointer capture may already be gone.
      }
      shield.classList.remove('lp-dragging');
      setAltLook(false);
    }

    function applyGesturePoint(active, point) {
      if (!active.bounds) {
        return;
      }
      const dx = point.screenX - active.startX;
      const dy = point.screenY - active.startY;

      if (active.mode === 'move') {
        const next = core.computeMoveBounds(active.bounds, dx, dy);
        sendMessage({
          type: 'move-pip-window',
          windowId,
          left: next.left,
          top: next.top
        }).catch(() => {});
      } else {
        // Keep the inner (video) area in the video aspect ratio. Use the
        // drag axis that moved the corner the most. The opposite corner
        // stays fixed: dragging the left or top corner moves the window edge.
        const frameWidth = active.frameWidth;
        const frameHeight = active.frameHeight;
        const startInnerWidth = Math.max(1, active.bounds.width - frameWidth);
        const startInnerHeight = Math.max(1, active.bounds.height - frameHeight);
        const corner = active.corner || 'br';
        const signX = corner === 'tr' || corner === 'br' ? 1 : -1;
        const signY = corner === 'bl' || corner === 'br' ? 1 : -1;
        const byX = startInnerWidth + signX * dx;
        const byY = (startInnerHeight + signY * dy) * active.aspect;
        const innerWidth = Math.abs(byX - startInnerWidth) >= Math.abs(byY - startInnerWidth)
          ? byX
          : byY;
        sendMessage({
          type: 'resize-pip-window',
          windowId,
          innerWidth,
          aspect: active.aspect,
          frameWidth,
          frameHeight,
          corner,
          startBounds: {
            left: active.bounds.left,
            top: active.bounds.top,
            width: active.bounds.width,
            height: active.bounds.height
          }
        }).catch(() => {});
      }
    }

    function scheduleGesture(active) {
      if (active.raf || !active.bounds || !active.lastPoint) {
        return;
      }
      active.raf = win.requestAnimationFrame(() => {
        active.raf = 0;
        if (gesture !== active || !active.lastPoint || !active.bounds) {
          return;
        }
        const point = active.lastPoint;
        active.lastPoint = null;
        applyGesturePoint(active, point);
      });
    }

    function startGesture(event, mode, corner) {
      if (gesture) {
        return;
      }
      if (windowId === null) {
        showHint('Window controls are not ready. Reopen the player.', 2200);
        return;
      }

      const active = {
        mode,
        corner: mode === 'resize' ? (corner || 'br') : null,
        pointerId: event.pointerId,
        target: shield,
        startX: event.screenX,
        startY: event.screenY,
        aspect: getVideoAspect(video),
        frameWidth: Math.max(0, win.outerWidth - win.innerWidth),
        frameHeight: Math.max(0, win.outerHeight - win.innerHeight),
        bounds: null,
        lastPoint: null,
        raf: 0
      };
      gesture = active;
      shield.classList.remove('lp-alt');
      setCornerLook(null);
      if (mode === 'move') {
        shield.classList.add('lp-dragging');
      }

      try {
        active.target.setPointerCapture(event.pointerId);
      } catch (_error) {
        // Pointer capture is best effort.
      }

      sendMessage({ type: 'get-pip-window', windowId }).then((response) => {
        if (gesture !== active) {
          return;
        }
        if (!response || !response.ok || !response.bounds) {
          showHint('Could not read the window position.', 2200);
          finishGesture();
          return;
        }
        active.bounds = response.bounds;
        if (active.lastPoint) {
          scheduleGesture(active);
        }
      }).catch(() => {
        if (gesture === active) {
          showHint('Could not read the window position.', 2200);
          finishGesture();
        }
      });
    }

    // Alt is the locked move/resize modifier. An Alt+click must never press the
    // close X or the control buttons: the mouse often rests on the X (it shows
    // on hover) when the user holds Alt to move the window. Alt+press anywhere
    // else on the player starts a move; a corner press starts a resize.
    let altPressBlockedClick = false;

    function onDocPointerDownCapture(event) {
      altPressBlockedClick = false;
      if (!event.altKey || event.ctrlKey || event.metaKey || event.pointerType === 'touch' || event.button !== 0) {
        return;
      }
      if (event.target === shield || (shield.contains && shield.contains(event.target))) {
        return;
      }
      altPressBlockedClick = true;
      event.preventDefault();
      event.stopPropagation();
      const corner = cornerAt(event);
      if (corner) {
        startGesture(event, 'resize', corner);
      } else {
        startGesture(event, 'move');
      }
    }

    function onDocClickCapture(event) {
      if (!altPressBlockedClick) {
        return;
      }
      altPressBlockedClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    function onShieldPointerDown(event) {
      if (event.button !== 0 && event.pointerType === 'mouse') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!event.altKey || event.ctrlKey || event.metaKey || event.pointerType === 'touch') {
        event.preventDefault();
        event.stopPropagation();
        showHint('Locked - hold Alt and drag to move');
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const corner = cornerAt(event);
      if (corner) {
        startGesture(event, 'resize', corner);
      } else {
        startGesture(event, 'move');
      }
    }

    function onShieldPointerMove(event) {
      if (gesture) {
        return;
      }
      setCornerLook(event.altKey ? cornerAt(event) : null);
    }

    function onShieldPointerLeave() {
      if (!gesture) {
        setCornerLook(null);
      }
    }

    function onPointerMove(event) {
      const active = gesture;
      if (!active || event.pointerId !== active.pointerId) {
        return;
      }
      if (!event.altKey) {
        finishGesture();
        showHint('Alt released - action canceled');
        return;
      }
      event.preventDefault();
      active.lastPoint = { screenX: event.screenX, screenY: event.screenY };
      if (active.bounds) {
        scheduleGesture(active);
      }
    }

    function onPointerEnd(event) {
      const active = gesture;
      if (!active || event.pointerId !== active.pointerId) {
        return;
      }
      if (event.type === 'pointerup' && event.altKey && active.bounds) {
        // Apply the last position right away instead of waiting for a frame.
        active.lastPoint = null;
        applyGesturePoint(active, { screenX: event.screenX, screenY: event.screenY });
      }
      finishGesture();
    }

    function onKeyDown(event) {
      if (event.key === 'Alt' || event.altKey) {
        setAltLook(true);
      }
      if (!event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.code === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        core.seekBy(video, -10);
        showHint('-10 seconds');
      } else if (event.code === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
        core.seekBy(video, 10);
        showHint('+10 seconds');
      } else if (event.code === 'Space') {
        event.preventDefault();
        event.stopPropagation();
        togglePlayback();
      }
    }

    function onKeyUp(event) {
      if (event.key === 'Alt') {
        setAltLook(false);
        if (gesture) {
          finishGesture();
          showHint('Alt released - action canceled');
        }
      }
    }

    function onBlur() {
      setAltLook(false);
      if (gesture) {
        finishGesture();
      }
    }

    function suppress(event) {
      event.preventDefault();
      event.stopPropagation();
    }

    function togglePlayback() {
      if (video.paused || video.ended) {
        if (video.ended) {
          try {
            video.currentTime = core.clampSeekTarget(0, video.duration, video.seekable);
          } catch (_error) {
            // The site may reject the seek. Play still starts when allowed.
          }
        }
        const result = video.play();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            showHint('The site blocked play. Press play again.', 2200);
          });
        }
      } else {
        video.pause();
      }
    }

    function syncPlayButton() {
      const paused = video.paused || video.ended;
      const state = paused ? 'paused' : 'playing';
      if (playButton.dataset.state === state) {
        return;
      }
      playButton.dataset.state = state;
      playButton.innerHTML = paused ? PLAY_ICON : PAUSE_ICON;
      playButton.setAttribute('aria-label', paused ? 'Play' : 'Pause');
      playButton.title = paused ? 'Play (Alt+Space)' : 'Pause (Alt+Space)';
    }

    rewindButton.addEventListener('click', () => {
      core.seekBy(video, -10);
      showHint('-10 seconds');
    });
    forwardButton.addEventListener('click', () => {
      core.seekBy(video, 10);
      showHint('+10 seconds');
    });
    playButton.addEventListener('click', togglePlayback);
    closeButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closeLockedPip();
    });

    shield.addEventListener('pointerdown', onShieldPointerDown);
    shield.addEventListener('click', suppress);
    shield.addEventListener('dblclick', suppress);
    shield.addEventListener('pointermove', onShieldPointerMove);
    shield.addEventListener('pointerleave', onShieldPointerLeave);

    doc.addEventListener('pointerdown', onDocPointerDownCapture, true);
    doc.addEventListener('click', onDocClickCapture, true);
    doc.addEventListener('pointermove', onPointerMove, { passive: false });
    doc.addEventListener('pointerup', onPointerEnd);
    doc.addEventListener('pointercancel', onPointerEnd);
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('keyup', onKeyUp);
    doc.addEventListener('contextmenu', suppress);
    doc.addEventListener('selectstart', suppress);
    doc.addEventListener('dragstart', suppress);

    win.addEventListener('blur', onBlur);
    video.addEventListener('play', syncPlayButton);
    video.addEventListener('playing', syncPlayButton);
    video.addEventListener('pause', syncPlayButton);
    video.addEventListener('ended', syncPlayButton);
    video.addEventListener('emptied', onVideoEmptied);
    video.addEventListener('loadedmetadata', onVideoMediaReady);
    video.addEventListener('loadeddata', onVideoMediaReady);
    video.addEventListener('playing', onVideoMediaReady);
    syncPlayButton();

    const state = {
      win,
      video,
      windowId,
      cleanup: null
    };

    function restoreVideo() {
      attributeObserver.disconnect();
      videoBoxObserver.disconnect();
      video.removeEventListener('play', syncPlayButton);
      video.removeEventListener('playing', syncPlayButton);
      video.removeEventListener('pause', syncPlayButton);
      video.removeEventListener('ended', syncPlayButton);
      video.removeEventListener('error', onVideoError);
      video.removeEventListener('loadedmetadata', onVideoAspectChange);
      video.removeEventListener('resize', onVideoAspectChange);
      video.removeEventListener('emptied', onVideoEmptied);
      video.removeEventListener('loadedmetadata', onVideoMediaReady);
      video.removeEventListener('loadeddata', onVideoMediaReady);
      video.removeEventListener('playing', onVideoMediaReady);

      video.controls = originalControls;
      video.disablePictureInPicture = originalDisablePictureInPicture;

      if (discardVideo) {
        // The site swapped in a new video and dropped this one. Do not put
        // the old video back on the page.
        try {
          video.pause();
        } catch (_error) {
          // The video may already be unloaded.
        }
        placeholder.remove();
        return;
      }

      if (placeholder.parentNode && placeholder.parentNode.isConnected) {
        placeholder.parentNode.insertBefore(video, placeholder.nextSibling);
        placeholder.remove();
      } else if (originalParent.isConnected) {
        originalParent.appendChild(video);
      } else {
        // The site replaced the old parent and the placeholder is gone.
        // Use the nearest connected old ancestor, or the page body.
        const fallback = originalAncestors.find((node) => node.isConnected) ||
          (pageDoc.body && pageDoc.body.isConnected ? pageDoc.body : pageDoc.documentElement);
        placeholder.remove();
        if (fallback) {
          fallback.appendChild(video);
        }
      }
    }

    function onVideoError() {
      if (pipState !== state) {
        return;
      }
      closeLockedPip();
      showMoveFallback(video, 'Playback failed in the locked player, so the video went back to the page.');
    }

    video.addEventListener('error', onVideoError);

    function onVideoEmptied() {
      if (!emptySince) {
        emptySince = Date.now();
      }
    }

    function onVideoMediaReady() {
      emptySince = 0;
    }

    function videoHasMedia(el) {
      return Boolean(el) && (Boolean(el.srcObject) || Boolean(el.getAttribute('src')) || el.readyState >= 1);
    }

    // A site that rebuilds its player may put a new video element on the
    // page and drop the old one. Look for that new video in the player
    // container, or on the page if the whole container was replaced.
    function findReplacementVideo() {
      const candidates = collectVideos().filter((el) =>
        el !== video &&
        el.isConnected &&
        videoHasMedia(el) &&
        (!el.paused || el.readyState >= 2)
      );
      if (candidates.length === 0) {
        return null;
      }
      const container = placeholder.parentNode;
      if (container && container.isConnected) {
        return candidates.find((el) => container.contains(el)) || null;
      }
      return candidates.find((el) => {
        try {
          const rect = el.getBoundingClientRect();
          return rect.width >= 80 && rect.height >= 45;
        } catch (_error) {
          return false;
        }
      }) || null;
    }

    // Move the player to a new video in the same PiP window. The old video
    // goes back to the page, unless the site had already dropped it.
    function switchVideo(next) {
      if (pipState !== state || switchingVideo) {
        return;
      }
      switchingVideo = true;
      clearInterval(healthTimer);
      const wasPlaying = !video.paused && !video.ended;
      if (videoRemovedAt && Date.now() - videoRemovedAt < 2500) {
        discardVideo = true;
      }
      teardown(false);
      try {
        setupLockedPip(
          win,
          next,
          windowId === null ? null : { ok: true, windowId },
          'The site swapped the video. The player now uses the new video.'
        );
      } catch (error) {
        try {
          if (!win.closed) {
            win.close();
          }
        } catch (_closeError) {
          // Nothing more to do.
        }
        showLauncher(
          'The site replaced the video, and the locked player could not switch to it: ' +
            String((error && error.message) || 'unknown error') + '.',
          false,
          true
        );
        return;
      }
      if (wasPlaying && next.paused) {
        const result = next.play();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      }
    }

    // If the site reloads the video, the player stays open and keeps its
    // buttons. If the site clears the video or swaps it for a new one, move
    // to the new video, or close with a clear message when nothing is left.
    function checkVideoHealth() {
      if (pipState !== state || switchingVideo) {
        return;
      }
      const hasMedia = videoHasMedia(video);
      if (hasMedia) {
        emptySince = 0;
      } else if (!emptySince) {
        emptySince = Date.now();
      }
      const removedRecently = Boolean(videoRemovedAt) && Date.now() - videoRemovedAt < 2500;
      if (!hasMedia || video.paused || video.ended || removedRecently) {
        const next = findReplacementVideo();
        if (next) {
          switchVideo(next);
          return;
        }
      }
      if (!hasMedia && Date.now() - emptySince >= EMPTY_GRACE_MS) {
        closeLockedPip();
        showLauncher(
          'The site removed or reloaded the video, so the locked player closed. Open the PiP again to keep watching.',
          false,
          true
        );
      }
    }

    // If the video's own aspect ratio becomes known (or changes), resize the
    // window so the video still fills it with no black borders.
    let lastAspect = getVideoAspect(video);

    function onVideoAspectChange() {
      if (windowId === null || pipState !== state) {
        return;
      }
      const aspect = getVideoAspect(video);
      if (!Number.isFinite(aspect) || Math.abs(aspect - lastAspect) < 0.01) {
        return;
      }
      lastAspect = aspect;
      sendMessage({
        type: 'resize-pip-window',
        windowId,
        innerWidth: Math.max(1, win.innerWidth),
        aspect,
        frameWidth: Math.max(0, win.outerWidth - win.innerWidth),
        frameHeight: Math.max(0, win.outerHeight - win.innerHeight)
      }).catch(() => {});
    }

    video.addEventListener('loadedmetadata', onVideoAspectChange);
    video.addEventListener('resize', onVideoAspectChange);

    // If anything else changes the window shape (the helper removing the
    // title bar, DPI changes, an outside resize), put the window back to the
    // video aspect ratio so the video scales evenly and never gets bars.
    let resizeTimer = 0;

    function fitWindowToVideoIfNeeded() {
      if (windowId === null || pipState !== state || gesture) {
        return;
      }
      const aspect = getVideoAspect(video);
      const innerWidthNow = win.innerWidth;
      const innerHeightNow = win.innerHeight;
      if (!innerWidthNow || !innerHeightNow || !Number.isFinite(aspect) || aspect <= 0) {
        return;
      }
      if (Math.abs(innerWidthNow / innerHeightNow - aspect) <= 0.02) {
        return;
      }
      sendMessage({
        type: 'resize-pip-window',
        windowId,
        innerWidth: Math.max(1, innerWidthNow),
        aspect,
        frameWidth: Math.max(0, win.outerWidth - win.innerWidth),
        frameHeight: Math.max(0, win.outerHeight - win.innerHeight)
      }).catch(() => {});
    }

    function onWindowResize() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fitWindowToVideoIfNeeded, 90);
    }

    win.addEventListener('resize', onWindowResize);
    resizeTimer = setTimeout(fitWindowToVideoIfNeeded, 250);

    // Chrome's own PiP title bar can only be removed by the Windows helper.
    // Tell the user when it is not running.
    setTimeout(() => {
      if (pipState !== state) {
        return;
      }
      sendMessage({ type: 'helper-status' }).then((response) => {
        if (pipState === state && (!response || !response.online)) {
          showHint('Start LockedPipHelper.exe to remove the top bar and ignore the mouse in games', 5000);
        }
      }).catch(() => {});
    }, 700);

    function teardown(notifyClosed) {
      if (cleanedUp) {
        return;
      }
      cleanedUp = true;
      finishGesture();
      clearTimeout(hintTimer);
      clearTimeout(resizeTimer);
      clearInterval(healthTimer);
      win.removeEventListener('resize', onWindowResize);
      win.removeEventListener('blur', onBlur);
      doc.removeEventListener('pointerdown', onDocPointerDownCapture, true);
      doc.removeEventListener('click', onDocClickCapture, true);
      doc.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('pointerup', onPointerEnd);
      doc.removeEventListener('pointercancel', onPointerEnd);
      doc.removeEventListener('keydown', onKeyDown);
      doc.removeEventListener('keyup', onKeyUp);
      doc.removeEventListener('contextmenu', suppress);
      doc.removeEventListener('selectstart', suppress);
      doc.removeEventListener('dragstart', suppress);
      restoreVideo();
      if (pipState === state) {
        pipState = null;
      }
      if (notifyClosed) {
        sendMessage({ type: 'pip-closed' }).catch(() => {});
      }
    }

    state.cleanup = () => teardown(true);

    healthTimer = setInterval(checkVideoHealth, HEALTH_INTERVAL_MS);

    pipState = state;
    if (notice) {
      showHint(notice, 2600);
    }
    win.addEventListener('pagehide', () => {
      state.cleanup();
    }, { once: true });
  }

  // ---------------------------------------------------------------------------
  // Entry points
  // ---------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'locked-pip-action') {
      return undefined;
    }

    if (pipState) {
      closeLockedPip();
      sendResponse({ ok: true, action: 'closed' });
      return undefined;
    }

    if (launcherIsVisible()) {
      hideLauncher();
      sendResponse({ ok: true, action: 'hidden' });
      return undefined;
    }

    const video = findBestVideo();
    if (!video) {
      showLauncher('No video found on this page. Start a video, then try again.', false, true);
      sendResponse({ ok: true, action: 'no-video' });
      return undefined;
    }

    showLauncher('Click "Open PiP" to pop this video out into the locked player.', true, false);
    sendResponse({ ok: true, action: 'shown' });
    return undefined;
  });

  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyP' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (pipState) {
      closeLockedPip();
    } else {
      openLockedPip();
    }
  }, true);

  document.addEventListener('fullscreenchange', () => {
    if (launcherHost && launcherHost.isConnected) {
      const parent = launcherParent();
      if (launcherHost.parentNode !== parent) {
        parent.appendChild(launcherHost);
      }
    }
  });
})();
