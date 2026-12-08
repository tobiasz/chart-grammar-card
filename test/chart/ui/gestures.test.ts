// The zoom gestures (src/chart/ui/gestures.ts) over a plot 100 px wide showing values 0–1000 at first, and what a press
// on a point does (src/chart/ui/activation.ts).

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Interactions } from '../../../src/chart/domain/config.ts';
import type { ZoomWindow } from '../../../src/chart/domain/zoom.ts';
import { activationOf, pressIntent, sameMoment } from '../../../src/chart/ui/activation.ts';
import { DOUBLE_TAP_TIME, type GesturePointer, type ZoomFrame, ZoomGestures } from '../../../src/chart/ui/gestures.ts';

const EXTENT: ZoomWindow = [0, 1000];

function setup({ brush = false, window = EXTENT }: { brush?: boolean; window?: ZoomWindow } = {}) {
  const state = { window, bands: [] as (readonly [number, number] | null)[], pauses: 0, zooms: 0 };
  const frame = (): ZoomFrame => ({ plotX: 0, plotY: 10, plotWidth: 100, plotHeight: 80, extent: EXTENT, window: state.window });
  const gestures = new ZoomGestures(brush, frame, {
    zoom: (w) => {
      state.zooms += 1;
      state.window = w ?? EXTENT;
    },
    brush: (band) => state.bands.push(band),
    pause: () => {
      state.pauses += 1;
    },
  });
  return { gestures, state };
}
const mouse = (x: number, extra: Partial<GesturePointer> = {}): GesturePointer => ({ id: 1, kind: 'mouse', x, button: 0, shift: false, time: 0, ...extra });
const finger = (id: number, x: number, time = 0): GesturePointer => ({ id, kind: 'touch', x, button: 0, shift: false, time });
const wheel = (x: number, deltaY: number, extra = {}) => ({ x, deltaX: 0, deltaY, zoomKey: false, shift: false, ...extra });

describe('zoom gestures', () => {
  it('Ctrl/⌘ + wheel zooms at the pointer; a plain wheel is the page’s', () => {
    const { gestures, state } = setup();
    assert.equal(gestures.wheel(wheel(25, 100)), false, 'the page scrolls');
    assert.equal(gestures.wheel(wheel(25, -240, { zoomKey: true })), true);
    assert.deepEqual(state.window, [125, 625], '250 stays under the pointer, the window halves');
    assert.equal(gestures.wheel(wheel(150, -240, { zoomKey: true })), false, 'outside the plot');
    assert.equal(gestures.wheel(wheel(50, 2400, { zoomKey: true })), true);
    assert.deepEqual(state.window, EXTENT, 'zooming out stops at the whole window');
  });

  it('pans with Shift + wheel or a horizontal wheel, only while zoomed', () => {
    const { gestures, state } = setup();
    assert.equal(gestures.wheel(wheel(50, 50, { shift: true })), false, 'nothing to pan');
    state.window = [200, 400];
    assert.equal(gestures.wheel(wheel(50, 50, { shift: true })), true);
    assert.deepEqual(state.window, [300, 500]);
    assert.equal(gestures.wheel({ x: 50, deltaX: -25, deltaY: 1, zoomKey: false, shift: false }), true);
    assert.deepEqual(state.window, [250, 450]);
    assert.equal(gestures.wheel(wheel(50, 50)), false, 'a vertical wheel still scrolls the page');
  });

  it('a mouse drag pans while zoomed: past the slop, against the drag, and the click after it is the drag’s', () => {
    const { gestures, state } = setup({ window: [200, 400] });
    gestures.down(mouse(50));
    assert.equal(gestures.move(mouse(52)), false, 'within the slop: hover goes on');
    assert.equal(gestures.move(mouse(40)), true);
    assert.deepEqual(state.window, [220, 420], 'dragged left: later');
    assert.equal(state.pauses, 1, 'the tooltip goes once');
    assert.equal(gestures.up(mouse(40)), true);
    assert.equal(gestures.active, false);
    const full = setup();
    full.gestures.down(mouse(50));
    assert.equal(full.gestures.move(mouse(10)), false, 'not zoomed: nothing to drag, the hover follows');
    assert.equal(full.gestures.up(mouse(10)), false);
  });

  it('brushes a range with the mouse and zooms to it; Shift + drag pans then; a narrow brush is a click', () => {
    const { gestures, state } = setup({ brush: true });
    gestures.down(mouse(20));
    gestures.move(mouse(30));
    gestures.move(mouse(60));
    assert.deepEqual(state.bands.at(-1), [20, 60]);
    assert.equal(gestures.up(mouse(60)), true);
    assert.equal(state.bands.at(-1), null);
    assert.deepEqual(state.window, [200, 600]);
    gestures.down(mouse(50, { shift: true }));
    gestures.move(mouse(25, { shift: true }));
    gestures.up(mouse(25, { shift: true }));
    assert.deepEqual(state.window, [300, 700], 'Shift + drag pans');
    const narrow = setup({ brush: true });
    narrow.gestures.down(mouse(50));
    narrow.gestures.move(mouse(55));
    assert.equal(narrow.gestures.up(mouse(55)), true, 'the click after it is the drag’s');
    assert.equal(narrow.state.zooms, 0);
    const right = setup({ brush: true });
    right.gestures.down(mouse(50, { button: 2 }));
    assert.equal(right.gestures.move(mouse(90, { button: 2 })), false, 'only the main button');
  });

  it('pinches with two fingers around their middle; one finger is the chart’s hover', () => {
    const { gestures, state } = setup();
    assert.equal(gestures.down(finger(1, 30)), false);
    assert.equal(gestures.move(finger(1, 60)), false, 'one finger moves the tooltip');
    assert.equal(gestures.down(finger(2, 70)), true);
    assert.equal(state.pauses, 1);
    // Fingers 10 px apart around 65 → 40 px apart around 65: four times closer.
    gestures.move(finger(1, 45));
    gestures.move(finger(2, 85));
    assert.deepEqual(state.window.map(Math.round), [488, 738]);
    assert.equal(gestures.up(finger(2, 85)), true);
    assert.equal(gestures.up(finger(1, 45)), false, 'the pinch is over');
  });

  it('a double click or a double tap shows the whole window again', () => {
    const { gestures, state } = setup({ window: [200, 400] });
    assert.equal(gestures.doubleClick(), true);
    assert.deepEqual(state.window, EXTENT);
    assert.equal(gestures.doubleClick(), false, 'nothing to reset');
    state.window = [200, 400];
    gestures.down(finger(1, 50, 0));
    assert.equal(gestures.up(finger(1, 51, 10)), false, 'a first tap');
    gestures.down(finger(1, 52, 100));
    assert.equal(gestures.up(finger(1, 52, 110)), true, 'a second tap soon after, near it');
    assert.deepEqual(state.window, EXTENT);
    state.window = [200, 400];
    gestures.down(finger(1, 50, 1000));
    gestures.up(finger(1, 50, 1000));
    gestures.down(finger(1, 50, 1000 + DOUBLE_TAP_TIME + 1));
    assert.equal(gestures.up(finger(1, 50, 1000 + DOUBLE_TAP_TIME + 1)), false, 'too late: two taps');
  });

  it('zooms with + and − at the focused point, pans with Shift + arrows; Escape takes a pan back', () => {
    const { gestures, state } = setup();
    assert.equal(gestures.key('+', false, 100), true);
    assert.deepEqual(state.window, [50, 550]);
    assert.equal(gestures.key('-', false, null), true);
    assert.deepEqual(state.window, EXTENT);
    assert.equal(gestures.key('-', false, null), false, 'no further out');
    assert.equal(gestures.key('ArrowRight', true, null), false, 'nothing to pan');
    state.window = [0, 200];
    assert.equal(gestures.key('ArrowRight', true, null), true);
    assert.deepEqual(state.window, [50, 250]);
    assert.equal(gestures.key('ArrowRight', false, null), false, 'arrows alone move the focus');
    gestures.down(mouse(50));
    gestures.move(mouse(10));
    assert.deepEqual(state.window, [130, 330]);
    assert.equal(gestures.cancel(), true);
    assert.deepEqual(state.window, [50, 250]);
    assert.equal(gestures.cancel(), false);
  });
});

describe('press on a point', () => {
  const interactions = (extra: Partial<Interactions> = {}): Interactions => ({ tap: 'more-info', pin: true, zoom: false, brush: false, sync: null, ...extra });
  const known = (e: string): boolean => e !== 'sensor.gone';

  it('a click activates; a finger first shows the moment, a second tap on it activates', () => {
    const t = new Date(2026, 11, 6, 12);
    assert.equal(pressIntent('mouse', t, null), 'activate');
    assert.equal(pressIntent('touch', t, null), 'inspect');
    assert.equal(pressIntent('touch', t, new Date(t)), 'activate', 'the same moment, another Date');
    assert.equal(pressIntent('touch', t, new Date(+t + 1)), 'inspect');
    assert.equal(sameMoment('Mon', 'Mon'), true);
    assert.equal(sameMoment(null, null), false);
  });

  it('opens more-info for a known entity, else pins, else nothing', () => {
    assert.deepEqual(activationOf('sensor.a', known, interactions()), { kind: 'more-info', entity: 'sensor.a' });
    assert.deepEqual(activationOf('sensor.gone', known, interactions()), { kind: 'pin' });
    assert.deepEqual(activationOf(null, known, interactions()), { kind: 'pin' });
    assert.deepEqual(activationOf('sensor.a', known, interactions({ tap: 'none' })), { kind: 'pin' });
    assert.deepEqual(activationOf('sensor.a', known, interactions({ tap: 'none', pin: false })), { kind: 'none' });
  });
});
