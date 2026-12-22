/*
 * Locked PiP service worker.
 *
 * The content script cannot move a Document PiP window itself: window.moveTo()
 * is disabled for those windows. Chrome's extension window API can move and
 * resize them, so the content script asks this worker to apply new bounds.
 */
importScripts('core.js');

const core = self.LockedPipCore;

const DEFAULT_TITLE = 'Locked PiP - show the Open button (or press Alt+P on the page)';
const UNAVAILABLE_TITLE =
  'Locked PiP cannot run on this page. Open a normal website with a video, then click again.';

async function sendAction(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'locked-pip-action' });
    return Boolean(response && response.ok);
  } catch (_error) {
    return false;
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || typeof tab.id !== 'number') {
    return;
  }

  if (await sendAction(tab.id)) {
    return;
  }

  // The tab may have been open before the extension loaded or reloaded, so
  // the content script is not there yet. activeTab lets us add it now.
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['core.js', 'content.js']
    });
  } catch (_error) {
    // Content scripts cannot run on chrome:// pages, the Web Store, PDFs, etc.
  }

  if (await sendAction(tab.id)) {
    return;
  }

  // Still no answer: show a short red badge and explain it in the tooltip.
  chrome.action.setBadgeBackgroundColor({ color: '#b3261e', tabId: tab.id }).catch(() => {});
  chrome.action.setBadgeText({ text: '!', tabId: tab.id }).catch(() => {});
  chrome.action.setTitle({ tabId: tab.id, title: UNAVAILABLE_TITLE }).catch(() => {});
  setTimeout(() => {
    chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => {});
    chrome.action.setTitle({ tabId: tab.id, title: DEFAULT_TITLE }).catch(() => {});
  }, 4000);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') {
    return undefined;
  }

  let work;

  switch (message.type) {
    case 'prepare-pip-window':
      work = listWindowIds().then((windowIds) => ({ windowIds }));
      break;
    case 'claim-pip-window':
      work = claimPipWindow(message);
      break;
    case 'get-pip-window':
      work = getWindowBounds(message.windowId);
      break;
    case 'move-pip-window':
      work = movePipWindow(message);
      break;
    case 'resize-pip-window':
      work = resizePipWindow(message);
      break;
    case 'pip-closed':
      work = notifyPipClosed();
      break;
    case 'helper-status':
      work = checkHelper();
      break;
    default:
      return undefined;
  }

  work.then(sendResponse).catch((error) => {
    sendResponse({ ok: false, error: String((error && error.message) || error) });
  });

  return true;
});

function toBounds(win) {
  return {
    left: win.left,
    top: win.top,
    width: win.width,
    height: win.height
  };
}

/*
 * The optional Windows helper (helper/LockedPipHelper.exe) listens on
 * 127.0.0.1:39813. It makes the PiP window click-through while another app is
 * in front. It is not required: if it is not running, these calls fail quietly.
 */
const HELPER_URL = 'http://127.0.0.1:39813/pip';
let pipFrame = { width: 0, height: 0 };

function notifyHelper(payload) {
  try {
    fetch(HELPER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {});
  } catch (_error) {
    // No helper running.
  }
}

function notifyPipBounds(win) {
  if (win && Number.isFinite(win.left) && Number.isFinite(win.top)) {
    const payload = toBounds(win);
    if (pipFrame.width > 0 || pipFrame.height > 0) {
      payload.innerWidth = Math.max(1, win.width - pipFrame.width);
      payload.innerHeight = Math.max(1, win.height - pipFrame.height);
    }
    notifyHelper(payload);
  }
}

async function notifyPipClosed() {
  pipFrame = { width: 0, height: 0 };
  notifyHelper({ clear: true });
  return { ok: true };
}

async function checkHelper() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 600);
    const response = await fetch(HELPER_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ping: true }),
      signal: controller.signal
    });
    clearTimeout(timer);
    return { ok: true, online: Boolean(response && response.ok) };
  } catch (_error) {
    return { ok: true, online: false };
  }
}

async function listAllWindows() {
  return chrome.windows.getAll({ populate: false });
}

async function listWindowIds() {
  const windows = await listAllWindows();
  return windows.map((win) => win.id);
}

/*
 * A Document PiP window shows up in chrome.windows.getAll() with
 * alwaysOnTop: true. Find the new window that appeared after requestWindow()
 * resolved. Retry briefly in case Chrome lists it a moment later.
 */
async function claimPipWindow(message) {
  const existing = new Set(Array.isArray(message.existingIds) ? message.existingIds : []);
  if (Number.isFinite(message.frameWidth) || Number.isFinite(message.frameHeight)) {
    pipFrame = {
      width: Number.isFinite(message.frameWidth) ? Math.max(0, message.frameWidth) : 0,
      height: Number.isFinite(message.frameHeight) ? Math.max(0, message.frameHeight) : 0
    };
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const windows = await listAllWindows();
    const fresh = windows.filter((win) => !existing.has(win.id));
    const pipWindow =
      fresh.find((win) => win.alwaysOnTop === true) ||
      (fresh.length === 1 ? fresh[0] : null);

    if (pipWindow) {
      notifyPipBounds(pipWindow);
      return { ok: true, windowId: pipWindow.id, bounds: toBounds(pipWindow) };
    }

    if (attempt < 5) {
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }

  return { ok: false, error: 'The new PiP window was not found.' };
}

async function getWindowBounds(windowId) {
  if (typeof windowId !== 'number') {
    return { ok: false, error: 'Missing window id.' };
  }
  try {
    const win = await chrome.windows.get(windowId);
    return { ok: true, bounds: toBounds(win) };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

async function movePipWindow(message) {
  if (typeof message.windowId !== 'number' ||
      !Number.isFinite(message.left) ||
      !Number.isFinite(message.top)) {
    return { ok: false, error: 'Invalid move request.' };
  }

  try {
    const win = await chrome.windows.update(message.windowId, {
      left: Math.round(message.left),
      top: Math.round(message.top)
    });
    notifyPipBounds(win);
    return { ok: true, bounds: toBounds(win) };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}

async function resizePipWindow(message) {
  if (typeof message.windowId !== 'number' ||
      !Number.isFinite(message.innerWidth) ||
      !Number.isFinite(message.aspect) ||
      message.aspect <= 0) {
    return { ok: false, error: 'Invalid resize request.' };
  }

  const frame = {
    width: Number.isFinite(message.frameWidth) ? Math.max(0, message.frameWidth) : 0,
    height: Number.isFinite(message.frameHeight) ? Math.max(0, message.frameHeight) : 0
  };
  pipFrame = frame;

  try {
    let win;
    const corner = typeof message.corner === 'string' ? message.corner : null;
    const start = message.startBounds;
    if (corner && start &&
        Number.isFinite(start.left) && Number.isFinite(start.top) &&
        Number.isFinite(start.width) && Number.isFinite(start.height)) {
      const bounds = core.fitResizeBounds(start, message.innerWidth, message.aspect, frame, corner);
      win = await chrome.windows.update(message.windowId, {
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height
      });
    } else {
      const size = core.fitOuterSizeForAspect(message.innerWidth, message.aspect, frame);
      win = await chrome.windows.update(message.windowId, {
        width: size.width,
        height: size.height
      });
    }
    notifyPipBounds(win);
    return { ok: true, bounds: toBounds(win) };
  } catch (error) {
    return { ok: false, error: String((error && error.message) || error) };
  }
}
