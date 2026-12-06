// Every public name of the card in one place, so a rename is a one-file change.
// A dev build overrides the element name (see package.json "dev") so it can run next to the installed card.

// Replaced by esbuild's `define` in a dev build (build.mjs); undeclared everywhere else.
declare const CARD_TAG_OVERRIDE: string | undefined;

export const CARD_TAG: string = typeof CARD_TAG_OVERRIDE !== 'undefined' ? CARD_TAG_OVERRIDE : 'chart-grammar-card';
export const CARD_TITLE = 'Chart Grammar Card';
export const CARD_DESCRIPTION = 'Layered charts from Home Assistant history, statistics, lists and forecasts, built on TanStack Charts';
export const DOCUMENTATION_URL = 'https://github.com/tobiasz/chart-grammar-card';
// window[GLOBAL_NAME]: {tc, helpers, marks, version} for custom marks and other modules.
export const GLOBAL_NAME = 'chartGrammarCard';
// Theme variables: --<prefix>-palette, --<prefix>-card-background, … (see README, "Theming").
export const CSS_PREFIX = '--chart-grammar';
export const VERSION = '0.4.0';
