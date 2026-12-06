// The card's CSS. Every visual default comes from Home Assistant theme variables; the card's own variables
// (prefix `P`) let a theme restyle just this card (see README, "Theming").

import { CSS_PREFIX as P } from '../names.ts';

export const STYLE = `
  :host { display: block; }
  ha-card {
    position: relative; height: 100%; overflow: hidden;
    background: var(${P}-card-background, var(--ha-card-background, var(--card-background-color, #fff)));
    border-radius: var(${P}-card-border-radius, var(--ha-card-border-radius, 12px));
    border-width: var(${P}-card-border-width, var(--ha-card-border-width, 1px));
    box-shadow: var(${P}-card-box-shadow, var(--ha-card-box-shadow, none));
    backdrop-filter: var(${P}-card-backdrop-filter, none);
    -webkit-backdrop-filter: var(${P}-card-backdrop-filter, none);
  }
  .header { display: flex; align-items: center; gap: 10px; padding: 8px 16px 0 8px; min-height: 42px; }
  .header[hidden] { display: none; }
  .icon { flex: 0 0 42px; width: 42px; height: 42px; border-radius: 50%; display: flex; align-items: center;
    justify-content: center; background: var(${P}-icon-background, rgba(127, 127, 127, 0.12)); }
  .icon ha-icon { --mdc-icon-size: 24px; color: var(${P}-icon-color, var(--primary-text-color)); }
  .name { font-size: 18px; font-weight: 600; line-height: 24px; color: var(--primary-text-color);
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .states { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 28px; padding: 12px 16px 4px; }
  .state b { font-size: 28px; font-weight: 500; letter-spacing: -0.01em; color: var(--primary-text-color); }
  .state i { font-style: normal; font-size: 16px; margin-left: 3px; color: var(--primary-text-color); opacity: .85; }
  .state i.tight { margin-left: 0; }
  .state span { display: block; font-size: 12px; color: var(--secondary-text-color); }
  .state.failed span { color: var(--error-color, #db4437); }
  .chart { color: var(--primary-text-color); padding: 4px 12px 10px;
    --ts-chart-tooltip-background: var(${P}-tooltip-background, var(--card-background-color, #fff));
    --ts-chart-tooltip-color: var(${P}-tooltip-color, var(--primary-text-color, #111));
    --ts-chart-tooltip-border: var(${P}-tooltip-border, 1px solid var(--divider-color, rgba(0, 0, 0, 0.12)));
    --ts-chart-tooltip-border-radius: var(${P}-tooltip-border-radius, 12px);
    --ts-chart-tooltip-shadow: var(${P}-tooltip-shadow, 0 6px 20px rgba(0, 0, 0, 0.18));
    --ts-chart-tooltip-font: 13px/1.45 var(--ha-font-family-body, Roboto, sans-serif); }
  .chart.edge { padding: 0; }
  .error { padding: 16px; color: var(--error-color, #db4437); white-space: pre-wrap; font-size: 13px; }
  .badge { position: absolute; top: 6px; right: 10px; max-width: 60%; padding: 1px 8px; border-radius: 10px;
    font-size: 11px; line-height: 18px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color: var(--error-color, #db4437); background: var(--card-background-color, #fff);
    box-shadow: 0 0 0 1px var(--divider-color, rgba(0, 0, 0, 0.12)); }
  .badge[hidden] { display: none; }
`;

/** The card's shadow DOM: header (icon, name), header states, chart area and error badge. */
export const TEMPLATE = `<style>${STYLE}</style><ha-card>
      <div class="header"><div class="icon"><ha-icon></ha-icon></div><div class="name"></div></div>
      <div class="states"></div><div class="chart"></div><div class="badge" hidden></div></ha-card>`;
