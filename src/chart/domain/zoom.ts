// Zoom windows on a continuous x axis (`interactions.zoom: x`): [start, end] numbers, milliseconds on a time axis,
// inside the extent the axis covers (the chart window). Every function returns a window inside its extent, at least
// MAX_ZOOM times narrower than it; `null` stands for the whole extent (not zoomed).

export type ZoomWindow = readonly [start: number, end: number];

/** The narrowest window is the extent over this. */
export const MAX_ZOOM = 1000;

const span = (w: ZoomWindow): number => w[1] - w[0];
const valid = (w: ZoomWindow): boolean => Number.isFinite(w[0]) && Number.isFinite(w[1]) && w[1] > w[0];

/** True when `w` covers the whole extent (it is not zoomed). */
export function isFullWindow(w: ZoomWindow, extent: ZoomWindow): boolean {
  return span(w) >= span(extent) * (1 - 1e-9);
}

/** Two windows alike (both null, or the same ends up to a millionth of their span). */
export function sameWindow(a: ZoomWindow | null, b: ZoomWindow | null): boolean {
  if (!a || !b) return a === b;
  const tolerance = Math.max(span(a), span(b)) * 1e-6;
  return Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;
}

/** `w` moved and resized into the extent: its span between the extent's and the narrowest, its ends inside. */
export function clampWindow(w: ZoomWindow, extent: ZoomWindow): ZoomWindow {
  if (!valid(extent)) return extent;
  const full = span(extent);
  const width = Math.min(full, Math.max(full / MAX_ZOOM, valid(w) ? span(w) : full));
  const start = Math.min(extent[1] - width, Math.max(extent[0], valid(w) ? w[0] : extent[0]));
  return [start, start + width];
}

/** The window as the card keeps it: null when it is the whole extent or invalid. */
export function zoomedWindow(w: ZoomWindow | null, extent: ZoomWindow): ZoomWindow | null {
  if (!w || !valid(w) || !valid(extent)) return null;
  if (w[1] <= extent[0] || w[0] >= extent[1]) return null;
  const c = clampWindow(w, extent);
  return isFullWindow(c, extent) ? null : c;
}

/** `w` scaled by `factor` around `anchor` (which stays where it is): below 1 zooms in, above 1 out. */
export function zoomAround(w: ZoomWindow, extent: ZoomWindow, anchor: number, factor: number): ZoomWindow {
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const a = Math.min(w[1], Math.max(w[0], anchor));
  return clampWindow([a + (w[0] - a) * f, a + (w[1] - a) * f], extent);
}

/** `w` moved by `delta` (later for a positive delta), stopping at the ends of the extent. */
export function panWindow(w: ZoomWindow, extent: ZoomWindow, delta: number): ZoomWindow {
  return clampWindow([w[0] + delta, w[1] + delta], extent);
}

/** The window between two values of a drag (in either direction). */
export function brushWindow(a: number, b: number, extent: ZoomWindow): ZoomWindow {
  return clampWindow([Math.min(a, b), Math.max(a, b)], extent);
}

/**
 * The window after the extent moved from `before` to `after` (a refresh or a live update moved the chart window on):
 * a window that reached the old end follows the new end (the latest data stays in view), any other stays where it
 * is. Null when it no longer overlaps the extent, or covers all of it.
 */
export function followWindow(w: ZoomWindow, before: ZoomWindow, after: ZoomWindow): ZoomWindow | null {
  const atEnd = Math.abs(w[1] - before[1]) <= span(w) * 1e-6;
  const moved: ZoomWindow = atEnd ? [after[1] - span(w), after[1]] : w;
  return zoomedWindow(moved, after);
}
