// Zoom windows (domain/zoom.ts): zooming around an anchor, panning, brushing and following a window that moved on,
// always inside the extent and never narrower than MAX_ZOOM allows.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  brushWindow, clampWindow, followWindow, isFullWindow, MAX_ZOOM, panWindow, sameWindow, zoomAround, zoomedWindow,
  type ZoomWindow,
} from '../../../src/chart/domain/zoom.ts';

const H = 36e5;
const DAY: ZoomWindow = [0, 24 * H];

describe('zoom windows', () => {
  it('zooms around an anchor that stays where it is on the axis', () => {
    const w = zoomAround(DAY, DAY, 12 * H, 0.25);
    assert.deepEqual(w, [9 * H, 15 * H]);
    const off = zoomAround(DAY, DAY, 6 * H, 0.5);
    // 6:00 at a quarter of the axis before and after.
    assert.equal((6 * H - off[0]) / (off[1] - off[0]), 0.25);
    assert.deepEqual(zoomAround([9 * H, 15 * H], DAY, 12 * H, 4), DAY, 'zooming out stops at the extent');
  });

  it('never zooms in further than MAX_ZOOM, nor outside the extent', () => {
    const w = zoomAround(DAY, DAY, 12 * H, 1e-9);
    assert.equal(w[1] - w[0], (24 * H) / MAX_ZOOM);
    assert.deepEqual(zoomAround([0, 2 * H], DAY, 0, 0.5), [0, H], 'an anchor at the start keeps the start');
    assert.deepEqual(clampWindow([-5 * H, -H], DAY), [0, 4 * H], 'moved inside, its span kept');
    assert.deepEqual(clampWindow([Number.NaN, H], DAY), DAY, 'an invalid window is the extent');
  });

  it('pans within the extent', () => {
    assert.deepEqual(panWindow([6 * H, 12 * H], DAY, 2 * H), [8 * H, 14 * H]);
    assert.deepEqual(panWindow([6 * H, 12 * H], DAY, 20 * H), [18 * H, 24 * H], 'stops at the end');
    assert.deepEqual(panWindow([6 * H, 12 * H], DAY, -20 * H), [0, 6 * H], 'and at the start');
  });

  it('brushes in either direction', () => {
    assert.deepEqual(brushWindow(9 * H, 6 * H, DAY), [6 * H, 9 * H]);
    assert.deepEqual(brushWindow(-H, 30 * H, DAY), DAY);
  });

  it('keeps null for the whole extent and drops windows outside it', () => {
    assert.equal(zoomedWindow(DAY, DAY), null);
    assert.equal(zoomedWindow([-2 * H, 26 * H], DAY), null);
    assert.equal(zoomedWindow([30 * H, 31 * H], DAY), null);
    assert.equal(zoomedWindow(null, DAY), null);
    assert.deepEqual(zoomedWindow([20 * H, 30 * H], DAY), [14 * H, 24 * H], 'overlapping: moved inside');
    assert.equal(isFullWindow(DAY, DAY), true);
    assert.equal(isFullWindow([0, 23 * H], DAY), false);
    assert.equal(sameWindow([0, H], [1e-3, H]), true);
    assert.equal(sameWindow([0, H], null), false);
    assert.equal(sameWindow(null, null), true);
  });

  it('follows the end when the window moves on; stays put otherwise', () => {
    const later: ZoomWindow = [H / 4, 24 * H + H / 4];
    assert.deepEqual(followWindow([18 * H, 24 * H], DAY, later), [18 * H + H / 4, 24 * H + H / 4], 'the latest data stays in view');
    assert.deepEqual(followWindow([6 * H, 9 * H], DAY, later), [6 * H, 9 * H], 'an earlier part stays');
    assert.deepEqual(followWindow([0, 2 * H], DAY, later), [H / 4, 2 * H + H / 4], 'moved inside when the start left the window');
    assert.equal(followWindow([0, 2 * H], DAY, [5 * H, 29 * H]), null, 'gone from the window');
    assert.equal(followWindow([0, 24 * H], DAY, later), null, 'the whole window');
  });

  it('works on numbers as on times', () => {
    assert.deepEqual(zoomAround([0, 100], [0, 100], 50, 0.1), [45, 55]);
    assert.deepEqual(panWindow([45, 55], [0, 100], -60), [0, 10]);
  });
});
