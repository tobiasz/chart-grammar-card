// Automatic series names (`z`) for lines, areas, dots and differences without one: the series identity that gives a
// mark its color, legend entry and tooltip line. The mark's `label`, otherwise the entity name (`series`) or the
// field / dataset name; with several entities "label · series". A name used by two datasets is suffixed with the
// dataset ("Outdoor · today", "Outdoor · yesterday"), so their lines get their own color and tooltip line.

import { markEntry, type MarkEntry } from '../../domain/config.ts';
import type { Datasets } from '../../../core/domain/rows.ts';
import type { CardContext } from './context.ts';
import { datasetMeta, emptyMeta, fieldName, fieldValue, markDatasetKey, markRows } from './mark-data.ts';

/** Marks that would merge in the grouped tooltip without a `z` (group null): they get one automatically. */
export const SERIES_MARKS: readonly string[] = ['lineY', 'lineX', 'areaY', 'areaX', 'dot', 'differenceY', 'differenceX'];

/** A row's series name. */
export type SeriesNamer = (d: unknown) => string;

interface SeriesMark {
  id: string;
  label: unknown;
  /** Distinct `series` of its rows, in first-seen order. */
  series: string[];
  /** Name without a `series`: the value field's label, the dataset or the mark id. */
  fallback: string;
  /** Who the names belong to: the dataset, or "#id" for literal rows. */
  owner: string;
}

/** The `series` of a row as text, or null when it has none. */
export function seriesOf(d: unknown): string | null {
  const s = fieldValue(d, 'series');
  return s != null && s !== '' ? String(s) : null;
}

/** Distinct `series` of rows, in first-seen order. */
export function distinctSeries(rows: readonly unknown[]): unknown[] {
  return [...new Set(rows.map((r) => (r ? fieldValue(r, 'series') : r)).filter((s) => s != null && s !== ''))];
}

/** Namers of the series marks among `entries` by mark id; null for a mark that gets no automatic `z`. */
export function seriesNamers(ctx: CardContext, entries: readonly MarkEntry[], data: Datasets): (id: string) => SeriesNamer | null {
  const owners = new Map<string, Set<string>>();
  const marks = new Map<string, SeriesMark>();
  entries.forEach((entry, i) => {
    const [name = '', raw] = markEntry(entry) ?? [];
    if (!SERIES_MARKS.includes(name) || !raw || raw.z !== undefined) return;
    let rows: readonly unknown[];
    try {
      rows = markRows(ctx, raw, data);
    } catch {
      return; // the mark itself reports it
    }
    const id = raw.id || `m${i}`;
    const key = markDatasetKey(ctx, raw);
    const meta = key ? datasetMeta(ctx, key) : emptyMeta();
    const valueField = fieldName(raw[name.endsWith('X') ? 'x' : 'y']);
    const fallback = String((valueField && meta.labels[valueField]) ?? key ?? id);
    const series = distinctSeries(rows).map(String);
    const owner = key ?? `#${id}`;
    marks.set(id, { id, label: raw.label, series, fallback, owner });
    if (raw.label !== undefined) return;
    for (const s of series.length ? series : [fallback]) {
      const set = owners.get(s) ?? new Set<string>();
      set.add(owner);
      owners.set(s, set);
    }
  });
  return (id) => {
    const m = marks.get(id);
    if (!m) return null;
    if (m.label !== undefined) return labelledNamer(String(m.label), m.series.length > 1);
    const unique = (s: string): string => ((owners.get(s)?.size ?? 0) > 1 ? `${s} · ${m.owner.replace(/^#/, '')}` : s);
    const base = unique(m.series.length === 1 ? m.series[0] ?? m.fallback : m.fallback);
    return (d) => {
      const s = seriesOf(d);
      return s ? unique(s) : base;
    };
  };
}

// A labelled mark: its label, or "label · series" when its rows have several series.
function labelledNamer(label: string, several: boolean): SeriesNamer {
  if (!several) return () => label;
  return (d) => {
    const s = seriesOf(d);
    return s ? `${label} · ${s}` : label;
  };
}
