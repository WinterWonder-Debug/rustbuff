/*
 * Shared helpers for Locked PiP.
 *
 * This file is loaded as a classic script by the content script, by the
 * service worker (importScripts), and by the Node tests (require).
 */
(function (root) {
  'use strict';

  var MIN_WINDOW_WIDTH = 320;
  var MIN_WINDOW_HEIGHT = 220;
  var MAX_WINDOW_WIDTH = 4096;
  var MAX_WINDOW_HEIGHT = 2304;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  /**
   * Clamp a seek target to the media's seekable range and duration.
   * seekable is a TimeRanges-like object (length, start(i), end(i)).
   */
  function clampSeekTarget(target, duration, seekable) {
    var low = 0;
    var high = Infinity;

    if (isFiniteNumber(duration) && duration > 0) {
      high = duration;
    }

    if (seekable && isFiniteNumber(seekable.length) && seekable.length > 0) {
      var rangeStart = seekable.start(0);
      var rangeEnd = seekable.end(seekable.length - 1);
      if (isFiniteNumber(rangeStart) && isFiniteNumber(rangeEnd) && rangeEnd > rangeStart) {
        low = Math.max(low, rangeStart);
        high = Math.min(high, rangeEnd);
      }
    }

    if (high < low) {
      high = low;
    }
    if (!isFiniteNumber(target)) {
      target = low;
    }
    return clamp(target, low, high);
  }

  /**
   * Seek a video by deltaSeconds and return the new target time.
   * Never throws for a normal HTMLVideoElement.
   */
  function seekBy(video, deltaSeconds) {
    if (!video) {
      return 0;
    }
    var current = isFiniteNumber(video.currentTime) ? video.currentTime : 0;
    var target = clampSeekTarget(current + deltaSeconds, video.duration, video.seekable);
    try {
      video.currentTime = target;
    } catch (_error) {
      // Some live streams reject seeks. Keep the target for the caller.
    }
    return target;
  }

  /**
   * Pick an inner window size (viewport) for the player. The window has no
   * control bar, so the inner size is the video box itself, in the video's
   * aspect ratio. Tall videos get a narrower window so the height stays
   * reasonable.
   */
  function fitInitialVideoBox(aspect) {
    if (!isFiniteNumber(aspect) || aspect <= 0) {
      aspect = 16 / 9;
    }
    aspect = clamp(aspect, 0.2, 5);

    var videoWidth = 480;
    var videoHeight = Math.round(videoWidth / aspect);
    var maxVideoHeight = 560;

    if (videoHeight > maxVideoHeight) {
      videoHeight = maxVideoHeight;
      videoWidth = Math.round(videoHeight * aspect);
    }
    if (videoWidth < 180) {
      videoWidth = 180;
      videoHeight = Math.round(videoWidth / aspect);
    }

    return {
      width: videoWidth,
      height: videoHeight,
      videoWidth: videoWidth,
      videoHeight: videoHeight
    };
  }

  /**
   * Convert a wanted inner width (video area width) into an outer window size
   * that keeps the inner area in the given aspect ratio. frame is the outer
   * minus inner size of the window (title bar and borders). MIN/MAX limits
   * are applied to the outer size and keep the aspect ratio.
   */
  function fitOuterSizeForAspect(innerWidth, aspect, frame, limits) {
    if (!isFiniteNumber(aspect) || aspect <= 0) {
      aspect = 16 / 9;
    }
    aspect = clamp(aspect, 0.2, 5);

    var fw = frame && isFiniteNumber(frame.width) ? Math.max(0, frame.width) : 0;
    var fh = frame && isFiniteNumber(frame.height) ? Math.max(0, frame.height) : 0;
    var maxWidth = (limits && limits.maxWidth) || MAX_WINDOW_WIDTH;
    var maxHeight = (limits && limits.maxHeight) || MAX_WINDOW_HEIGHT;

    var wantWidth = isFiniteNumber(innerWidth) ? innerWidth : 480;
    var width = Math.max(1, wantWidth);
    var height = width / aspect;

    var minInnerWidth = Math.max(1, MIN_WINDOW_WIDTH - fw);
    if (width < minInnerWidth) {
      width = minInnerWidth;
      height = width / aspect;
    }
    var minInnerHeight = Math.max(1, MIN_WINDOW_HEIGHT - fh);
    if (height < minInnerHeight) {
      height = minInnerHeight;
      width = height * aspect;
    }

    var maxInnerWidth = Math.max(1, maxWidth - fw);
    if (width > maxInnerWidth) {
      width = maxInnerWidth;
      height = width / aspect;
    }
    var maxInnerHeight = Math.max(1, maxHeight - fh);
    if (height > maxInnerHeight) {
      height = maxInnerHeight;
      width = height * aspect;
    }

    return {
      width: Math.round(width + fw),
      height: Math.round(height + fh),
      innerWidth: Math.round(width),
      innerHeight: Math.round(height)
    };
  }

  /**
   * Bounds for a corner resize. corner is 'tl', 'tr', 'bl' or 'br' and names
   * the corner the user drags. The opposite corner stays at the same place,
   * so dragging a left or top corner also moves left or top.
   */
  function fitResizeBounds(startBounds, innerWidth, aspect, frame, corner, limits) {
    var size = fitOuterSizeForAspect(innerWidth, aspect, frame, limits);
    var name = corner === 'tl' || corner === 'tr' || corner === 'bl' || corner === 'br' ? corner : 'br';
    var left = startBounds && isFiniteNumber(startBounds.left) ? startBounds.left : 0;
    var top = startBounds && isFiniteNumber(startBounds.top) ? startBounds.top : 0;
    var width = startBounds && isFiniteNumber(startBounds.width) ? startBounds.width : size.width;
    var height = startBounds && isFiniteNumber(startBounds.height) ? startBounds.height : size.height;
    if (name === 'tl' || name === 'bl') {
      left = left - (size.width - width);
    }
    if (name === 'tl' || name === 'tr') {
      top = top - (size.height - height);
    }
    return {
      left: Math.round(left),
      top: Math.round(top),
      width: size.width,
      height: size.height,
      innerWidth: size.innerWidth,
      innerHeight: size.innerHeight
    };
  }

  /**
   * Move target for a window, relative to where the gesture started.
   */
  function computeMoveBounds(startBounds, dx, dy) {
    return {
      left: Math.round(startBounds.left + dx),
      top: Math.round(startBounds.top + dy)
    };
  }

  var api = {
    MIN_WINDOW_WIDTH: MIN_WINDOW_WIDTH,
    MIN_WINDOW_HEIGHT: MIN_WINDOW_HEIGHT,
    clamp: clamp,
    clampSeekTarget: clampSeekTarget,
    seekBy: seekBy,
    fitInitialVideoBox: fitInitialVideoBox,
    fitOuterSizeForAspect: fitOuterSizeForAspect,
    fitResizeBounds: fitResizeBounds,
    computeMoveBounds: computeMoveBounds
  };

  root.LockedPipCore = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
