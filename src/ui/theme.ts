// TanStack theme tokens from CSS variables: the card's own (CSS_PREFIX) first, then Home Assistant's. Read on
// every draw, so a theme switch shows on the next draw.

import type { CardTheme } from '../adapters/tanstack/context.ts';
import { DEFAULT_THEME } from '../adapters/tanstack/helpers.ts';
import { CSS_PREFIX as P } from '../names.ts';

export function themeFromCss(element: Element): CardTheme {
  const cs = getComputedStyle(element);
  const v = (name: string): string => cs.getPropertyValue(name).trim();
  const palette = v(`${P}-palette`);
  return {
    foreground: v(`${P}-foreground`) || v('--secondary-text-color') || DEFAULT_THEME.foreground,
    muted: v(`${P}-muted`) || v('--secondary-text-color') || DEFAULT_THEME.muted,
    grid: v(`${P}-grid`) || v('--divider-color') || DEFAULT_THEME.grid,
    background: 'transparent',
    palette: palette ? palette.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_THEME.palette,
  };
}
