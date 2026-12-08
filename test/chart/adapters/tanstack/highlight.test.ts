// `highlight: series`: which charts highlight, and what dims when a point is focused. Focus is resolved the way the
// DOM host resolves it (TanStack's pointer focus, then its mark-state pass over the laid-out scene), so these are
// the opacities the browser paints.

import * as tc from '@tanstack/charts';
import type { ChartFocusState, ChartPoint, SceneNode } from '@tanstack/charts';
import { resolveChartPointerFocus, resolveFocusPresentation, resolveMarkStateScene } from '@tanstack/charts/cursor/host';
import { renderChartSvg } from '@tanstack/charts/svg';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CustomMark } from '../../../../src/chart/adapters/tanstack/context.ts';
import { DEFAULT_MAX_POINTS, DIMMED_OPACITY, paintedPoints } from '../../../../src/chart/adapters/tanstack/highlight.ts';
import type { CardConfig, MarkOptionsConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets, Row } from '../../../../src/core/domain/rows.ts';
import { at, builder, RANGE, type Scene } from './helpers.ts';

const SIZE = { width: 600, height: 220 };

// Rows of several series over the window's first hours: series k is k * step higher.
function rooms(names: readonly string[], hours = 6, step = 10, extra: (h: number) => Row = () => ({})): Row[] {
  return names.flatMap((s, k) => Array.from({ length: hours }, (_, h) => ({ t: at(h), v: 20 + k * step + (h % 3), series: s, ...extra(h) })));
}
const ROOMS = ['Kitchen', 'Office', 'Bedroom'];
const roomsConfig = (marks: CardConfig['marks'], extra: Partial<CardConfig> = {}): CardConfig => ({ data: { r: { history: ['a', 'b', 'c'] } }, marks, ...extra });

function layout(config: CardConfig, data: Datasets, customMarks?: Record<string, CustomMark>) {
  const b = builder(config, data, RANGE, { customMarks });
  const definition = b.build();
  return { b, definition, scene: tc.createChartScene(definition, SIZE) };
}

type Focus = { focus: ChartFocusState; pointer: { x: number; y: number } | null };

// Focus as the host makes it for a pointer at `p` (the definition's focus mode: grouped, or the nearest point).
function pointerAt(scene: Scene, mode: unknown, p: { x: number; y: number }, extra: Partial<ChartFocusState> = {}): Focus {
  const grouped = resolveChartPointerFocus(scene, mode as never, p.x, p.y, Number.POSITIVE_INFINITY);
  const group = grouped ?? [tc.findNearestPoint(scene, p.x, p.y, 48)].filter((q): q is ChartPoint => q !== null);
  const primary = group[0];
  assert.ok(primary, 'a point under the pointer');
  return { focus: { primary, group, source: 'pointer', pinned: false, ...extra }, pointer: { x: p.x, y: p.y } };
}

const pointOf = (scene: Scene, group: string, index = 3): ChartPoint => {
  const points = scene.points.filter((p) => p.group === group);
  const p = points[Math.min(index, points.length - 1)];
  assert.ok(p, `a point of ${group}`);
  return p;
};

// The painted leaves after the mark-state pass: kind, series (its points' group, else the one in its key) and opacity.
function painted(scene: Scene, f: Focus | null, stateFocus?: ChartFocusState): { kind: string; key: string; series: string; opacity: number }[] {
  const resolved = resolveMarkStateScene(scene, f?.focus ?? null, f?.pointer ?? null, stateFocus ?? f?.focus ?? null).scene;
  const out: { kind: string; key: string; series: string; opacity: number }[] = [];
  const visit = (nodes: readonly SceneNode[]): void => {
    for (const n of nodes) {
      if (n.kind === 'group') {
        // The focus layer (rings) is not a mark.
        if (!n.focus) visit(n.children);
        continue;
      }
      // Marks only (their keys hold the mark id), not axes or legends.
      if (!['polyline', 'area', 'rect', 'dot', 'label'].includes(n.kind) || !/(^|:)m\d+(:|$)/.test(n.key)) continue;
      const i = (n as { interaction?: { point?: ChartPoint; points?: readonly ChartPoint[] } }).interaction;
      const group = i?.point?.group ?? i?.points?.[0]?.group ?? /:string:\d+:([^:]+)/.exec(n.key)?.[1] ?? '';
      out.push({ kind: n.kind, key: n.key, series: String(group), opacity: n.style?.opacity ?? 1 });
    }
  };
  visit(resolved.nodes);
  return out;
}

// "series kind" of every dimmed leaf, and of every lit one, each sorted and unique.
function dimmed(leaves: ReturnType<typeof painted>): { dim: string[]; lit: string[] } {
  const label = (l: { kind: string; series: string }): string => `${l.series} ${l.kind}`;
  const dim = new Set(leaves.filter((l) => l.opacity === DIMMED_OPACITY).map(label));
  const lit = new Set(leaves.filter((l) => l.opacity !== DIMMED_OPACITY).map(label));
  return { dim: [...dim].sort(), lit: [...lit].sort() };
}

const hasStates = (nodes: readonly SceneNode[]): boolean => nodes.some((n) => n.kind === 'group' && (n.states !== undefined || hasStates(n.children)));

describe('highlight: which charts highlight', () => {
  it('highlights two or more series by default, not one, not marks without series', () => {
    assert.deepEqual([...(layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), { r: rooms(ROOMS) }).b.highlight?.series ?? [])], ROOMS);
    assert.equal(layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), { r: rooms(['Kitchen']) }).b.highlight, null);
    // A heatmap (continuous color) and unlabelled bars are no series.
    const cells = rooms(ROOMS).map((r) => ({ ...r, hour: (r['t'] as Date).getHours() }));
    assert.equal(layout(roomsConfig([{ cell: { x: 'hour', y: 'series', color: 'v' } }], { color: { type: 'continuous' } }), { r: cells }).b.highlight, null);
    assert.equal(layout(roomsConfig([{ barY: { x: 'hour', y: 'v' } }]), { r: cells }).b.highlight, null);
    // A difference is one series, both boundaries included.
    const power = [0, 1, 2, 3].map((h) => ({ t: at(h), solar: h, house: 2 }));
    assert.equal(layout({ data: { p: { rows: [] } }, marks: [{ differenceY: { x: 't', y1: 'house', y2: 'solar' } }] }, { p: power }).b.highlight, null);
  });

  it('none (or false) adds no states; series with one series is a no-op', () => {
    const data = { r: rooms(ROOMS) };
    for (const highlight of ['none', false] as const) {
      const { b, scene } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { highlight }), data);
      assert.equal(b.highlight, null);
      assert.equal(hasStates(scene.nodes), false, `highlight: ${String(highlight)}`);
    }
    const one = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { highlight: 'series' }), { r: rooms(['Kitchen']) });
    assert.equal(one.b.highlight, null);
    assert.equal(hasStates(one.scene.nodes), false);
    assert.equal(hasStates(layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), data).scene.nodes), true);
  });

  it('by default not above the painted-point limit, unless asked for', () => {
    const lines = roomsConfig([{ lineY: { x: 't', y: 'v' } }]);
    const per = Math.floor(DEFAULT_MAX_POINTS / 2);
    assert.ok(layout(lines, { r: rooms(['A', 'B'], per) }).b.highlight, `${2 * per} points`);
    assert.equal(layout(lines, { r: rooms(['A', 'B'], per + 1) }).b.highlight, null, `${2 * per + 2} points`);
    assert.ok(layout({ ...lines, highlight: 'series' }, { r: rooms(['A', 'B'], per + 1) }).b.highlight);
    // A dot, bar, rect or cell is an element of its own: it weighs six points of a line; a difference row two.
    assert.equal(paintedPoints([{ name: 'lineY', rows: [1, 2] }, { name: 'dot', rows: [1, 2] }, { name: 'differenceY', rows: [1] }]), 2 + 12 + 2);
    const bars = roomsConfig([{ barY: { x: 'hour', y: 'v', z: 'series' } }]);
    const hourly = (n: number) => rooms(['A', 'B'], n, 10, (h) => ({ hour: h }));
    assert.ok(layout(bars, { r: hourly(Math.floor(DEFAULT_MAX_POINTS / 12)) }).b.highlight);
    assert.equal(layout(bars, { r: hourly(Math.floor(DEFAULT_MAX_POINTS / 12) + 1) }).b.highlight, null);
  });

  it('in a facet counts the series of one cell: a facet by series does not highlight by default', () => {
    const data = { r: rooms(ROOMS) };
    const bySeries = roomsConfig([{ lineY: { x: 't', y: 'v' } }], { facet: { by: 'series' } });
    assert.equal(layout(bySeries, data).b.highlight, null);
    assert.deepEqual([...(layout({ ...bySeries, highlight: 'series' }, data).b.highlight?.series ?? [])], ROOMS);
    // Two days, every room in each: three series in a cell.
    const days = rooms(ROOMS, 6, 10, (h) => ({ day: h < 3 ? 'Mon' : 'Tue' }));
    assert.ok(layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { facet: { by: 'day' } }), { r: days }).b.highlight);
  });

  it('leaves the description and the table view as they are', () => {
    const config = roomsConfig([{ areaY: { x: 't', y: 'v', gradient: true, decorative: true } }, { lineY: { x: 't', y: 'v', unit: '°C' } }]);
    const data = { r: rooms(ROOMS) };
    const on = layout(config, data).b;
    const off = layout({ ...config, highlight: 'none' }, data).b;
    assert.ok(on.highlight);
    assert.equal(on.description(), off.description());
    assert.deepEqual(on.table(), off.table());
    assert.ok(on.table().rows.length > 0);
  });

  it('gives custom marks and definitions no states', () => {
    const custom: CustomMark = (rows, options, { tc: t }) => {
      assert.equal(options['states'], undefined);
      return t.lineY(rows, options as never);
    };
    const { b } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }, { myLine: { x: 't', y: 'v', z: 'series' } }]), { r: rooms(ROOMS) }, { myLine: custom });
    assert.ok(b.highlight);
    const def = layout({ data: { r: { rows: [] } }, definition: 'return {marks: [tc.lineY(data.r, {x: "t", y: "v", z: "series"})], scales: {x: {scale: helpers.scaleUtc}, y: {scale: helpers.scaleLinear}}}' }, { r: rooms(ROOMS) });
    assert.equal(def.b.highlight, null);
    assert.equal(hasStates(def.scene.nodes), false);
  });
});

describe('highlight: what dims on focus', () => {
  it('changes nothing without focus', () => {
    const config = roomsConfig([{ areaY: { x: 't', y: 'v', gradient: true, decorative: true } }, { lineY: { x: 't', y: 'v' } }]);
    const data = { r: rooms(ROOMS) };
    const { scene } = layout(config, data);
    assert.equal(resolveMarkStateScene(scene, null).scene, scene);
    // The state groups are plain <g> wrappers: every painted element is the same as without highlighting.
    const paint = (svg: string): string[] => svg.match(/<(?!g[ >]|\/g)[a-z][^>]*>/g) ?? [];
    const off = tc.createChartScene(builder({ ...config, highlight: 'none' }, data).build(), SIZE);
    assert.deepEqual(paint(renderChartSvg(scene, { ariaLabel: 't' })), paint(renderChartSvg(off, { ariaLabel: 't' })));
  });

  it('nearest focus: the focused series keeps its look, the others dim', () => {
    const { scene, definition } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }, { dot: { x: 't', y: 'v' } }], { focus: 'nearest' }), { r: rooms(ROOMS) });
    const f = pointerAt(scene, definition.focus, pointOf(scene, 'Office'));
    assert.deepEqual(dimmed(painted(scene, f)), {
      dim: ['Bedroom dot', 'Bedroom polyline', 'Kitchen dot', 'Kitchen polyline'],
      lit: ['Office dot', 'Office polyline'],
    });
  });

  it('grouped focus (group-x): the series nearest to the pointer stays, with the focus ring on its point', () => {
    const { scene, definition } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), { r: rooms(ROOMS) });
    assert.equal(definition.focus, 'group-x');
    const p = pointOf(scene, 'Bedroom');
    const f = pointerAt(scene, definition.focus, { x: p.x, y: p.y + 2 });
    assert.equal(f.focus.group.length, 3, 'one point per series');
    assert.deepEqual(dimmed(painted(scene, f)), { dim: ['Kitchen polyline', 'Office polyline'], lit: ['Bedroom polyline'] });
    const ring = resolveFocusPresentation(scene, f.focus, f.pointer);
    const rings: string[] = [];
    const keys = (nodes: readonly SceneNode[]): void => nodes.forEach((n) => (n.kind === 'group' ? keys(n.children) : rings.push(n.key)));
    keys([...ring.under, ...ring.over]);
    assert.equal(rings.length, 1);
    assert.match(rings[0] ?? '', /Bedroom/);
  });

  it('grouped focus over stacked areas: the band under the pointer stays', () => {
    const { scene, definition } = layout(roomsConfig([{ areaY: { x: 't', y: 'v', layout: 'stack' } }]), { r: rooms(ROOMS) });
    for (const room of ROOMS) {
      const p = pointOf(scene, room);
      const f = pointerAt(scene, definition.focus, { x: p.x, y: p.y + 3 });
      assert.deepEqual(dimmed(painted(scene, f)).lit, [`${room} area`]);
    }
  });

  it('keyboard dims with nearest focus, not with grouped focus (it moves along x, one point per x)', () => {
    const data = { r: rooms(ROOMS) };
    for (const [focus, dims] of [['nearest', true], ['group-x', false]] as const) {
      const { scene, definition } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { focus }), data);
      const f = pointerAt(scene, definition.focus ?? focus, pointOf(scene, 'Office'), { source: 'keyboard' });
      assert.equal(dimmed(painted(scene, { ...f, pointer: null })).dim.length > 0, dims, focus);
    }
  });

  it('a cursor synced from another card, programmatic focus and restored grouped focus pick no series; a pinned tooltip keeps it', () => {
    const { scene, definition } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), { r: rooms(ROOMS) });
    const f = pointerAt(scene, definition.focus, pointOf(scene, 'Office'));
    assert.deepEqual(dimmed(painted(scene, { ...f, pointer: null })).dim, [], 'pointer source without a pointer here');
    assert.deepEqual(dimmed(painted(scene, { focus: { ...f.focus, source: 'programmatic' }, pointer: f.pointer })).dim, []);
    assert.deepEqual(dimmed(painted(scene, { focus: { ...f.focus, source: 'restored' }, pointer: null })).dim, []);
    const pinned = { focus: { ...f.focus, pinned: true }, pointer: f.pointer };
    assert.deepEqual(dimmed(painted(scene, pinned)).lit, ['Office polyline']);
  });

  it('a hovered legend item dims the other series (interactiveColorLegend hover: series)', () => {
    const { scene } = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }]), { r: rooms(ROOMS) });
    const group = scene.points.filter((p) => p.group === 'Kitchen');
    const legend: ChartFocusState = { primary: group[0] as ChartPoint, group, source: 'legend', pinned: false };
    assert.deepEqual(dimmed(painted(scene, null, legend)), { dim: ['Bedroom polyline', 'Office polyline'], lit: ['Kitchen polyline'] });
  });

  it('bars dim per series: grouped by z, or by color without z', () => {
    const daily = rooms(['bought', 'sold']).map((r) => ({ ...r, hour: (r['t'] as Date).getHours() }));
    const layouts: MarkOptionsConfig[] = [{ z: 'series', layout: 'group' }, { color: 'series' }];
    for (const channels of layouts) {
      const { scene, definition } = layout(roomsConfig([{ barY: { x: 'hour', y: 'v', ...channels } }]), { r: daily });
      const p = pointOf(scene, 'sold');
      const f = pointerAt(scene, definition.focus, { x: p.x, y: p.y + 2 });
      assert.deepEqual(dimmed(painted(scene, f)), { dim: ['bought rect'], lit: ['sold rect'] }, JSON.stringify(channels));
    }
  });

  it('decorative areas dim with the series they carry; context marks never dim', () => {
    const config = roomsConfig([
      { rect: { data: 'band', x: 'full', y1: 'low', y2: 'high', fill: '#34d399' } },
      { rect: { data: 'band', x1: 'from', x2: 'to', y1: 'low', y2: 'high', decorative: true } },
      { ruleY: { values: [25] } },
      { areaY: { data: 'r', x: 't', y: 'v', gradient: true, decorative: true } },
      { lineY: { data: 'r', x: 't', y: 'v' } },
      { crosshair: { x: true, y: false } },
    ], { data: { r: { history: ['a', 'b', 'c'] }, band: { rows: [] } } });
    const data = { r: rooms(ROOMS), band: [{ low: 22, high: 24, from: at(1), to: at(2) }] };
    const { scene, definition } = layout(config, data);
    const p = pointOf(scene, 'Kitchen');
    const leaves = painted(scene, pointerAt(scene, definition.focus, { x: p.x, y: p.y + 2 }));
    assert.deepEqual(dimmed(leaves).dim, ['Bedroom area', 'Bedroom polyline', 'Office area', 'Office polyline']);
    assert.equal(leaves.filter((l) => l.kind === 'rect').length, 2);
    assert.ok(leaves.filter((l) => l.kind === 'rect').every((l) => l.opacity === 1), 'bands keep their look');
  });

  it('single-series areas filling to the axis dim too (one dataset each, a label to share with the line)', () => {
    const t = (v: number): Row[] => [0, 1, 2, 3].map((h) => ({ t: at(h), v: v + h }));
    const config: CardConfig = {
      data: { today: { rows: [] }, yesterday: { rows: [] } },
      marks: [
        { areaY: { data: 'yesterday', x: 't', y: 'v', gradient: true, decorative: true, label: 'yesterday' } },
        { lineY: { data: 'yesterday', x: 't', y: 'v', label: 'yesterday' } },
        { areaY: { data: 'today', x: 't', y: 'v', gradient: true, decorative: true, label: 'today' } },
        { lineY: { data: 'today', x: 't', y: 'v', label: 'today' } },
      ],
    };
    const { scene, definition } = layout(config, { today: t(10), yesterday: t(20) });
    const p = pointOf(scene, 'today', 2);
    assert.deepEqual(dimmed(painted(scene, pointerAt(scene, definition.focus, p))), {
      dim: ['yesterday area', 'yesterday polyline'],
      lit: ['today area', 'today polyline'],
    });
  });

  it('a difference dims both its lines (its fills take no states) and stays lit as a whole', () => {
    const rows = [0, 1, 2, 3, 4].map((h) => ({ t: at(h), solar: h % 3, house: 1, v: 5 + h }));
    const config: CardConfig = {
      data: { p: { rows: [] } },
      marks: [{ differenceY: { x: 't', y1: 'house', y2: 'solar', label: 'energy' } }, { lineY: { x: 't', y: 'v', label: 'outdoor' } }],
    };
    const { scene, definition } = layout(config, { p: rows });
    const lines = (f: Focus) => painted(scene, f).filter((l) => l.key.startsWith('m0') && l.kind === 'polyline').map((l) => l.opacity);
    const fills = (f: Focus) => painted(scene, f).filter((l) => l.kind === 'area').map((l) => l.opacity);
    const onOutdoor = pointerAt(scene, definition.focus, pointOf(scene, 'outdoor'));
    assert.deepEqual(lines(onOutdoor), [DIMMED_OPACITY, DIMMED_OPACITY]);
    assert.ok(fills(onOutdoor).length > 0 && fills(onOutdoor).every((o) => o === 1));
    const energy = scene.points.find((q) => q.group === 'energy' && q.markId.endsWith('primary'));
    assert.ok(energy);
    const onEnergy = pointerAt(scene, definition.focus, energy);
    assert.deepEqual(lines(onEnergy), [1, 1]);
    assert.deepEqual(dimmed(painted(scene, onEnergy)).dim, ['outdoor polyline']);
  });

  it("keeps the mark's own states: they apply after the dim state and win where they overlap", () => {
    const lines = (states: unknown) => {
      const { scene, definition } = layout(roomsConfig([{ lineY: { x: 't', y: 'v', states } }], { focus: 'nearest' }), { r: rooms(ROOMS) });
      const f = pointerAt(scene, definition.focus, pointOf(scene, 'Office'));
      const resolved = resolveMarkStateScene(scene, f.focus, f.pointer).scene;
      const out: Record<string, string> = {};
      const visit = (nodes: readonly SceneNode[]): void => nodes.forEach((n) => {
        if (n.kind === 'group') visit(n.children);
        else if (n.kind === 'polyline') out[/:string:\d+:([^:]+)/.exec(n.key)?.[1] ?? n.key] = `${n.style?.opacity ?? 1}/${n.style?.strokeWidth}`;
      });
      visit(resolved.nodes);
      return out;
    };
    assert.deepEqual(lines([{ when: { focus: 'primary' }, style: { strokeWidth: 4 } }]), { Kitchen: '0.3/2.25', Office: '1/4', Bedroom: '0.3/2.25' });
    assert.deepEqual(lines([{ when: { focus: 'unmatched' }, style: { opacity: 0.6 } }]), { Kitchen: '0.6/2.25', Office: '1/2.25', Bedroom: '0.6/2.25' });
  });

  it('text with a series dims with it; cells without one never', () => {
    const cells = rooms(ROOMS).map((r) => ({ ...r, hour: (r['t'] as Date).getHours() }));
    const config = roomsConfig([
      { cell: { data: 'c', x: 'hour', y: 'v', color: 'v', decorative: true } },
      { lineY: { x: 't', y: 'v', xScale: 'time' } },
      { text: { x: 't', y: 'v', z: 'series', text: 'series', xScale: 'time' } },
    ], { data: { r: { history: ['a', 'b', 'c'] }, c: { rows: [] } }, focus: 'nearest', scales: { time: { channel: 'x', type: 'time', axis: false } } });
    const { scene, definition } = layout(config, { r: rooms(ROOMS), c: cells });
    const p = pointOf(scene, 'Office');
    const leaves = painted(scene, pointerAt(scene, definition.focus, p));
    assert.ok(leaves.filter((l) => l.kind === 'label' && l.series !== 'Office').every((l) => l.opacity === DIMMED_OPACITY));
    assert.ok(leaves.filter((l) => l.kind === 'label' && l.series === 'Office').every((l) => l.opacity === 1));
    assert.ok(leaves.filter((l) => l.kind === 'rect').every((l) => l.opacity === 1), 'cells keep their look');
  });

  it('in a facet: the focused series stays in every cell, other cells dim with highlight: series', () => {
    const days = rooms(ROOMS, 6, 10, (h) => ({ day: h < 3 ? 'Mon' : 'Tue' }));
    const byDay = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { facet: { by: 'day', axes: 'cell' } }), { r: days });
    const f = pointerAt(byDay.scene, undefined, pointOf(byDay.scene, 'Office', 1));
    assert.deepEqual(dimmed(painted(byDay.scene, f)), { dim: ['Bedroom polyline', 'Kitchen polyline'], lit: ['Office polyline'] });
    assert.equal(painted(byDay.scene, f).filter((l) => l.series === 'Office').length, 2, 'Office in both cells');

    const bySeries = layout(roomsConfig([{ lineY: { x: 't', y: 'v' } }], { facet: { by: 'series' }, highlight: 'series' }), { r: rooms(ROOMS) });
    const g = pointerAt(bySeries.scene, undefined, pointOf(bySeries.scene, 'Kitchen'));
    assert.deepEqual(dimmed(painted(bySeries.scene, g)), { dim: ['Bedroom polyline', 'Office polyline'], lit: ['Kitchen polyline'] });
  });
});
