'use strict';

const assert = require('node:assert/strict');
const core = require('../core.js');

function ranges(list) {
  return {
    length: list.length,
    start(i) { return list[i][0]; },
    end(i) { return list[i][1]; }
  };
}

// Seek targets stay inside VOD duration.
assert.equal(core.clampSeekTarget(-5, 100, ranges([[0, 100]])), 0);
assert.equal(core.clampSeekTarget(50, 100, ranges([[0, 100]])), 50);
assert.equal(core.clampSeekTarget(150, 100, ranges([[0, 40]])), 40);
assert.equal(core.clampSeekTarget(105, 100, ranges([[0, 100]])), 100);
assert.equal(core.clampSeekTarget(95, 100, ranges([[0, 100]])), 95);

// Live streams clamp to the seekable window.
assert.equal(core.clampSeekTarget(10, Infinity, ranges([[30, 90]])), 30);
assert.equal(core.clampSeekTarget(100, Infinity, ranges([[30, 90]])), 90);
assert.equal(core.clampSeekTarget(50, NaN, ranges([])), 50);
assert.equal(core.clampSeekTarget(NaN, 100, ranges([[0, 100]])), 0);

// seekBy uses currentTime + delta and returns the new target.
const fakeVideo = {
  currentTime: 12,
  duration: 100,
  seekable: ranges([[0, 100]])
};
assert.equal(core.seekBy(fakeVideo, -10), 2);
assert.equal(fakeVideo.currentTime, 2);
assert.equal(core.seekBy(fakeVideo, 10), 12);
assert.equal(core.seekBy(fakeVideo, -100), 0);

// A throwing seek setter must not break the UI.
assert.doesNotThrow(() => {
  core.seekBy({
    currentTime: 10,
    duration: 100,
    seekable: ranges([[0, 100]]),
    set currentTime(_value) { throw new Error('seek refused'); }
  }, 10);
});

// Initial sizes: the inner box is the video, in the video aspect ratio.
const wide = core.fitInitialVideoBox(16 / 9);
assert.equal(wide.width, 480);
assert.equal(wide.height, 270);
assert.equal(wide.videoHeight, 270);

const tall = core.fitInitialVideoBox(9 / 16);
assert.equal(tall.videoHeight, 560);
assert.equal(tall.height, 560);
assert.equal(tall.width, 315);

const weird = core.fitInitialVideoBox(0);
assert.equal(weird.width, 480);
assert.equal(weird.height, 270);

// Move bounds are relative to the starting position.
assert.deepEqual(
  core.computeMoveBounds({ left: 100, top: 200, width: 480, height: 270 }, 25.4, -40.6),
  { left: 125, top: 159 }
);

// Outer size for a wanted inner width keeps the aspect ratio and the frame.
const outer = core.fitOuterSizeForAspect(480, 16 / 9, { width: 16, height: 42 });
assert.deepEqual(outer, { width: 496, height: 312, innerWidth: 480, innerHeight: 270 });

// Small and large sizes are clamped by the outer limits without losing aspect.
const tiny = core.fitOuterSizeForAspect(10, 16 / 9, { width: 16, height: 42 });
assert.ok(tiny.width >= core.MIN_WINDOW_WIDTH, 'tiny width is clamped');
assert.ok(tiny.height >= core.MIN_WINDOW_HEIGHT, 'tiny height is clamped');
assert.ok(
  Math.abs((tiny.width - 16) / (tiny.height - 42) - 16 / 9) < 0.01,
  'tiny size keeps aspect ratio'
);
const huge = core.fitOuterSizeForAspect(99999, 16 / 9, { width: 16, height: 42 }, { maxWidth: 1600, maxHeight: 900 });
assert.ok(huge.width <= 1600 && huge.height <= 900, 'huge size is clamped');
assert.ok(
  Math.abs((huge.width - 16) / (huge.height - 42) - 16 / 9) < 0.01,
  'huge size keeps aspect ratio'
);

// Corner resizes keep the opposite corner in place and the video aspect ratio.
const startBox = { left: 100, top: 200, width: 496, height: 312 };
const resizeFrame = { width: 16, height: 42 };
const brBox = core.fitResizeBounds(startBox, 560, 16 / 9, resizeFrame, 'br');
assert.deepEqual(brBox, { left: 100, top: 200, width: 576, height: 357, innerWidth: 560, innerHeight: 315 });
const tlBox = core.fitResizeBounds(startBox, 560, 16 / 9, resizeFrame, 'tl');
assert.deepEqual(tlBox, { left: 20, top: 155, width: 576, height: 357, innerWidth: 560, innerHeight: 315 });
const trBox = core.fitResizeBounds(startBox, 560, 16 / 9, resizeFrame, 'tr');
assert.deepEqual(trBox, { left: 100, top: 155, width: 576, height: 357, innerWidth: 560, innerHeight: 315 });
const blBox = core.fitResizeBounds(startBox, 560, 16 / 9, resizeFrame, 'bl');
assert.deepEqual(blBox, { left: 20, top: 200, width: 576, height: 357, innerWidth: 560, innerHeight: 315 });
// Shrinking a corner also keeps the opposite corner fixed.
const shrinkBox = core.fitResizeBounds(startBox, 400, 16 / 9, resizeFrame, 'tl');
assert.equal(shrinkBox.left + shrinkBox.width, startBox.left + startBox.width);
assert.equal(shrinkBox.top + shrinkBox.height, startBox.top + startBox.height);

console.log('core tests passed');
