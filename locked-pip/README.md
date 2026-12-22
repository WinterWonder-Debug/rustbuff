# Locked Picture-in-Picture

A Chrome extension (Manifest V3) that moves the video on the current page into a custom always-on-top window. The player is just the video, with rounded corners and the same aspect ratio as the video, so there are no black borders. The video area ignores normal clicks, taps, and drags. Hold **Alt** to move the window or resize it from any of its four corners; the window always keeps the video aspect ratio and scales evenly. The window is resized back to the video aspect ratio if anything else changes its shape. Play/pause, 10-second skip, and a close **X** sit over the video and fade in when you move the mouse over the player. They work with a normal click. With the Windows helper running (below), Chrome's top title bar is removed too.

## Install

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `locked-pip` folder.
4. Pin **Locked Picture-in-Picture** to the toolbar (optional).

Requires desktop Chrome 124 or newer. Windows, macOS, and Linux are supported by Chrome's Document Picture-in-Picture API.

## Use

1. Open a page with an HTML5 video and start playback.
2. Click the extension icon. A small **Locked Picture-in-Picture** panel appears at the top of the page, with the extension version (for example `v1.0.0`) in its title. Click **Open PiP**.
   Chrome does not let a toolbar click open a PiP window directly, so this second click is required.
   You can skip both clicks: press **Alt+P** on the page to open or close the player.
3. The player opens in its own always-on-top window. The page's video is moved into it and moves back when the player closes.

| Action | How |
| --- | --- |
| Play / pause | Click the play/pause button. With the PiP window focused, press **Alt+Space**. |
| Rewind 10 seconds | Click the rewind button. With the PiP window focused, press **Alt+Left**. |
| Fast forward 10 seconds | Click the forward button. With the PiP window focused, press **Alt+Right**. |
| Move the window | Hold **Alt** and drag anywhere on the video area. |
| Resize the window | Hold **Alt** and drag any corner of the video (corner marks appear while Alt is held). The opposite corner stays in place, and the window keeps the video aspect ratio and scales evenly. |
| Close | Click the **X** at the top-right of the video. You can also press **Alt+P** on the original page or click the toolbar icon. Without the Windows helper, the window title-bar **X** also works. |
| Plain click, tap, or drag on the video | Blocked. The video does not pause, seek, or move. |

The video sits in its own box inside the player, and page nodes that a site adds to the PiP document (for example a video end screen next to the video) are removed from the PiP. So the buttons keep working when a video completes; Play restarts an ended video and Rewind still seeks it. If the site reloads the same video (for example a quality switch), the player stays open and keeps its buttons. If the site swaps in a new video element, the player moves to that new video in the same window. If the site removes the video and gives nothing back to play, the player closes and shows a message on the page.

While a gesture is active, releasing Alt cancels it. The play/pause and skip buttons sit over the bottom of the video and accept a normal click while they are shown. Holding Alt never presses a button: Alt+press on the close X or the buttons starts a move (or a resize near a corner) instead, so a click with Alt held cannot close the player. At all other times that area is part of the locked video, so plain clicks there do nothing.

## Ignore the mouse while a game is focused (Windows helper)

Chrome does not let an extension make its window ignore the mouse. A small included Windows helper does that at the operating-system level.

1. Double-click `helper/LockedPipHelper.exe` in this folder. It starts silently (no window).
   To start it at sign-in, run `helper/Install Startup.cmd` once.
2. Open the locked player as usual.

The helper also removes Chrome's top title bar from the PiP window, so only the video is visible. Use the **X** at the top-right of the video to close the player.

When another program (your game) is the front window, the PiP window becomes click-through: the mouse passes over it, clicks go to the game, the controls do not appear, and the PiP does not take focus. When Chrome is the front window, the PiP works normally.

To use the PiP buttons while the game keeps focus: move the mouse over the PiP video and press **Alt**. The PiP becomes clickable (the controls appear) and you can click its buttons. It becomes click-through again when the mouse leaves the player.

| Helper hotkey | Effect |
| --- | --- |
| **Ctrl+Alt+L** | Toggle interactive mode. Use it in the game to let the mouse click the PiP controls. Press it again, or click the game, to lock the mouse back to the game. |
| **Ctrl+Alt+Shift+L** | Exit the helper and remove the click-through setting from the PiP window. |

The helper starts before or after the player opens. When exactly one PiP window is open, the helper finds it by itself within a moment, even if the window was opened before the helper started.

Details: the helper only changes the topmost Chrome window whose size and position match the PiP window that the extension reports. It listens on `127.0.0.1:39813` only, accepts only local requests, and writes a short log to `%TEMP%\locked-pip-helper.log`. The first line of the log shows the helper version (for example `helper start version 1.0.0`). It needs 64-bit Windows 10 (1607) or newer. Without the helper running, the extension behaves as before.

## Limits

These limits come from Chrome, Windows, and the sites. The extension cannot remove them.

- **Without the Windows helper, a click on the PiP window can still take keyboard focus from a game.** Windows makes the clicked always-on-top window active before the page receives the event. A browser extension cannot make a top-level window click-through or non-activating; that needs the included Windows helper, which changes native window styles. With the helper running and another app in front, mouse hover, clicks, and focus theft on the PiP window are stopped.
- **Chrome's title bar and window edges.** Without the Windows helper, Chrome's PiP title bar stays at the top, and dragging the title bar moves the window without Alt. With the helper running, the title bar is clipped away and the native edges cannot be dragged; the X over the video closes the player, Alt+drag moves the window, and Alt+drag on any corner resizes it. If the helper is not running, Chrome's title bar and native edges still work as usual.
- **Exclusive fullscreen games may cover the player.** Use borderless or windowed fullscreen so an always-on-top window can stay visible.
- **Protected streaming video may refuse to move.** The extension finds the page's `<video>` and moves that same element into the custom window. Some DRM players (for example on Disney+, Hulu, Crunchyroll, or Netflix) may stop playback, show a black frame, or throw an error when this happens. If Chrome reports a playback error, or the video cannot move, the extension puts the video back on the page and the panel offers **Use Chrome PiP**. One click on that button opens Chrome's own floating player for the video. Chrome's player is not locked and is not click-through. Paying streaming services were not available for testing, so those sites are unverified. Site subtitles, overlays, and custom player buttons do not move with the video.
- **Videos inside cross-origin iframes or closed shadow roots may not be found.** Normal top-level players on YouTube and other sites are supported. Only the top frame of each page is scanned.
- **The site can react to the move.** A site may pause the video, change the layout, or replace the player when its video leaves the page. Press Play in the locked player if that happens.
- **`chrome://` pages, the Chrome Web Store, and PDF viewers cannot run content scripts.** Clicking the icon there shows a short `!` badge.

## Privacy and permissions

The extension collects no data and makes no external network requests. It runs a content script on pages so it can find videos and show the Open PiP panel; Chrome shows this as "read and change all your data on all websites." It asks for the `activeTab` and `scripting` permissions so a toolbar click can add that script to a tab that was open before the extension loaded. The background worker lists browser windows to find the new PiP window, then moves or resizes that window when you hold Alt and drag, or when the video aspect ratio becomes known. It sends the PiP window size and position to `127.0.0.1:39813` (the local computer only) so the optional Windows helper can find the same window; if the helper is not running, nothing happens. The helper only changes the style of that one Chrome window and makes no network connections of its own.

## Files

- `manifest.json` - extension manifest.
- `background.js` - toolbar click, PiP window lookup, move/resize through `chrome.windows.update`.
- `core.js` - shared seek, sizing, and bounds helpers.
- `content.js` - launcher panel, video picker, PiP player, lock shield, controls, and Alt drag/resize handling.
- `helper/LockedPipHelper.exe` - optional Windows helper that makes the PiP window click-through while another app is in front. Source is `helper/LockedPipHelper.cs`; rebuild with `helper/Build Helper.cmd`.
- `helper/Install Startup.cmd` - adds a Windows Startup shortcut for the helper.
- `icons/` - toolbar and extension icons.
- `tests/` - Node tests for the helpers and a real-browser end-to-end test.

## Tests

```sh
cd locked-pip
npm install
npx playwright-core install chromium
npm test
```

`npm test` runs the helper tests and then opens a separate Chromium test window. It needs a desktop session, because it opens a real PiP window and uses real mouse input. On the first run it downloads a 4 MB Sintel trailer from `media.w3.org` into `tests/.tmp/` (ignored by Git). The test checks:

- Alt+P opens the player and moves the video.
- Plain clicks and drags on the video do nothing.
- Play/pause and +-10 second buttons work, including after the video ends and when the page adds an overlay or moves the video's parent.
- The player stays open after the site reloads the video, switches to a new video element when the site swaps it, and closes with a message when the site clears the video and leaves nothing to play.
- Alt+drag moves the window; plain drag does not.
- Alt+drag on any of the four corners resizes the window and keeps the opposite corner; plain corner drag does not.
- Closing through the toolbar and through the native window restores the page video.

The automated test was run on Windows with Playwright's Chromium 161 build. The installed Google Chrome 159 and the named streaming services were not exercised by the automated test.
