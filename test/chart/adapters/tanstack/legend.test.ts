// The legend's buttons (adapters/tanstack/legend.ts) as TanStack's host mounts them: one pressed button per series in
// the legend's order, drawn into the chart container (in the minimal DOM), toggling through the view, emphasizing the
// hovered series for highlight.ts, and announcing when every series is hidden.

import * as tc from '@tanstack/charts';
import type { ChartFocusState } from '@tanstack/charts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Element } from '../../../fixtures/dom.ts';
import { LEGEND_CONTROL, type LegendControl } from '../../../../src/chart/adapters/tanstack/legend.ts';
import type { CardConfig } from '../../../../src/chart/domain/config.ts';
import type { Datasets, Row } from '../../../../src/core/domain/rows.ts';
import { at, builder, RANGE } from './helpers.ts';

const rows = (series: string, base: number): Row[] => [0, 1, 2].map((h) => ({ t: at(h), v: base + h, series, entity: `sensor.${series}` }));
const config: CardConfig = {
  data: { a: { history: ['sensor.kitchen', 'sensor.office'] }, b: { history: 'sensor.goal' } },
  marks: [{ lineY: { data: 'a', x: 't', y: 'v' } }, { lineY: { data: 'b', x: 't', y: 'v', strokeDasharray: '2 2', label: 'dashed' } }],
  color: { legend: true },
};
const data: Datasets = { a: [...rows('Kitchen', 20), ...rows('Office', 30)], b: rows('Goal', 25) };

function mounted(hidden: ReadonlySet<string> = new Set(), toggled: unknown[] = []) {
  const b = builder(config, data, RANGE, { view: { hidden, onLegendToggle: (v, visible) => toggled.push([v, visible]) } });
  const scene = tc.createChartScene(b.build(), { width: 600, height: 220 });
  const control = scene.controls?.find((c) => (c as { kind?: string }).kind === 'card-legend') as LegendControl;
  assert.ok(control, 'a legend control');
  const container = new Element('div');
  const svg = new Element('svg');
  svg.offsetLeft = 12;
  svg.offsetTop = 4;
  container.append(svg);
  const emphasis: (ChartFocusState | null)[] = [];
  const instance = LEGEND_CONTROL.create({
    container: container as unknown as HTMLElement,
    surface: { element: svg },
    setStateFocus: (f: ChartFocusState | null) => emphasis.push(f),
  });
  instance.update(control, scene);
  const root = container.children.find((c) => c.className === 'series-legend');
  assert.ok(root, 'the legend in the container');
  const buttons = (): Element[] => root.children.filter((c) => c.tagName === 'BUTTON');
  return { b, scene, control, container, root, buttons, instance, emphasis };
}

describe('legend buttons', () => {
  it('draws a pressed button per series where the legend is, its swatch a line in the dash drawn', () => {
    const { root, buttons, control } = mounted();
    assert.deepEqual(buttons().map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Kitchen', 'true'], ['Office', 'true'], ['dashed', 'true']]);
    assert.equal(root.getAttribute('role'), 'group');
    assert.equal(root.getAttribute('aria-label'), 'Pokaż lub ukryj serie');
    assert.equal(root.style.getPropertyValue('left') || (root.style as unknown as Record<string, string>)['left'], `${12 + control.bounds.x}px`);
    const swatch = (b: Element): Element | undefined => b.children[0]?.children[0]?.children[0];
    assert.equal(swatch(buttons()[2] as Element)?.tagName, 'LINE');
    assert.match(swatch(buttons()[2] as Element)?.getAttribute('style') ?? '', /stroke-dasharray: 2 2/);
    assert.equal(swatch(buttons()[0] as Element)?.tagName, 'LINE', 'every line a line when one is dashed');
  });

  it('toggles its series; a hidden series stays in its place, unpressed, and all hidden is announced', () => {
    const toggled: unknown[] = [];
    const { buttons, root } = mounted(new Set(['Office']), toggled);
    assert.deepEqual(buttons().map((b) => b.getAttribute('aria-pressed')), ['true', 'false', 'true']);
    buttons()[1]?.onclick?.();
    buttons()[0]?.onclick?.();
    assert.deepEqual(toggled, [['Office', true], ['Kitchen', false]]);
    const status = root.children.find((c) => c.getAttribute('role') === 'status');
    assert.equal(status?.textContent, '');
    const all = mounted(new Set(['Kitchen', 'Office', 'dashed']));
    assert.equal(all.root.children.find((c) => c.getAttribute('role') === 'status')?.textContent, 'Żadna seria nie jest pokazana');
    assert.equal(all.root.children.at(-1)?.getAttribute('role'), 'status', 'after the buttons');
  });

  it('emphasizes the hovered or focused series (source legend), and stops on leave and destroy', () => {
    const { buttons, emphasis, instance, container } = mounted();
    buttons()[1]?.onpointerenter?.();
    const hovered = emphasis.at(-1);
    assert.equal(hovered?.source, 'legend');
    assert.ok(hovered?.group.length && hovered.group.every((p) => p.group === 'Office'));
    buttons()[1]?.onpointerleave?.();
    assert.equal(emphasis.at(-1), null);
    buttons()[0]?.onfocus?.();
    assert.equal(emphasis.at(-1)?.primary.group, 'Kitchen');
    instance.destroy();
    assert.equal(emphasis.at(-1), null);
    assert.equal(container.children.length, 1, 'only the chart is left');
  });

  it('keeps its buttons across updates, so a focused button stays the same element', () => {
    const m = mounted();
    const before = m.buttons();
    const next = builder(config, data, RANGE, { view: { hidden: new Set(['Kitchen']) } });
    const scene = tc.createChartScene(next.build(), { width: 600, height: 220 });
    m.instance.update(scene.controls?.find((c) => (c as { kind?: string }).kind === 'card-legend'), scene);
    assert.deepEqual(m.buttons(), before);
    assert.equal(m.buttons()[0]?.getAttribute('aria-pressed'), 'false');
    assert.equal(m.instance.contains(m.buttons()[0]), true);
    assert.equal(m.instance.contains(new Element('div')), false);
    assert.throws(() => m.instance.update({ kind: 'other' }, scene), /card legend control/);
  });
});
