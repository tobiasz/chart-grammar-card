// What the card offers to definitions, custom marks and other modules (window.chartGrammarCard.helpers), and the
// theme it starts from.

import { type ChartTheme, defaultChartTheme } from '@tanstack/charts';
import { d3AreaXCurve } from '@tanstack/charts/d3/area-x';
import { d3Curve } from '@tanstack/charts/d3/shape';
import { decorative } from '@tanstack/charts/mark/decorative';
import { scaleBand } from '@tanstack/charts/scales/band';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scaleOrdinal } from '@tanstack/charts/scales/ordinal';
import { scalePoint } from '@tanstack/charts/scales/point';
import { scaleUtc } from '@tanstack/charts/scales/time';
import { tooltip } from '@tanstack/charts/tooltip';
import { scaleTime } from './local-time-scale.ts';

/** The helpers; `scaleTime` labels its ticks in English until a chart build gives it the card's labels. */
export const HELPERS = {
  decorative, d3AreaXCurve, d3Curve, scaleBand, scaleLinear, scaleOrdinal, scalePoint, scaleTime: scaleTime(), scaleUtc,
  tooltip,
};
export type Helpers = typeof HELPERS;

export const DEFAULT_THEME: ChartTheme = {
  foreground: '#6b7280',
  muted: '#9ca3af',
  grid: 'rgba(127, 127, 127, 0.18)',
  background: 'transparent',
  palette: defaultChartTheme.palette,
};
