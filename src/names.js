// Every public name of the card in one place, so a rename is a one-file change.
// A dev build overrides the element name (see package.json "dev") so it can run next to the installed card.

/* global CARD_TAG_OVERRIDE */
export const CARD_TAG = typeof CARD_TAG_OVERRIDE !== 'undefined' ? CARD_TAG_OVERRIDE : 'chart-grammar-card';
export const CARD_TITLE = 'Chart Grammar Card';
export const CARD_DESCRIPTION = 'Layered charts from Home Assistant history and statistics, built on TanStack Charts';
// window[GLOBAL_NAME]: {tc, helpers, marks, version} for custom marks and other modules.
export const GLOBAL_NAME = 'chartGrammarCard';
// Theme variables: --<prefix>-palette, --<prefix>-card-background, … (see README, "Theming").
export const CSS_PREFIX = '--chart-grammar';
export const VERSION = '0.3.0';
