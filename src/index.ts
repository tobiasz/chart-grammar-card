// Entry of the bundle: the window.chartGrammarCard registry (TanStack, the helpers, custom marks), the custom element
// and its entry in Home Assistant's card picker. Loading the file twice (two dashboards, a dev build) keeps the
// first element and the marks already registered.

import * as tc from '@tanstack/charts';
import { HELPERS } from './adapters/tanstack/helpers.ts';
import { CARD_DESCRIPTION, CARD_TAG, CARD_TITLE, DOCUMENTATION_URL, GLOBAL_NAME, VERSION } from './names.ts';
import { ChartGrammarCard } from './ui/card.ts';

/** window.chartGrammarCard: what other modules use to register marks or build their own charts. */
interface Registry {
  tc?: typeof tc;
  helpers?: typeof HELPERS;
  /** name → (rows, options, {tc, helpers, hass}) => mark, usable in YAML like a built-in mark. */
  marks?: Record<string, unknown>;
  version?: string;
}

/** An entry of Home Assistant's card picker. */
interface CustomCard {
  type: string;
  name: string;
  description: string;
  documentationURL: string;
}

const page = window as Window & { [GLOBAL_NAME]?: Registry; customCards?: CustomCard[] };

const registry = (page[GLOBAL_NAME] = page[GLOBAL_NAME] || {});
registry.tc = tc;
registry.helpers = HELPERS;
registry.marks = registry.marks || {};
registry.version = VERSION;
// Read on every draw: marks registered later (or a replaced `marks` object) are used from the next draw on.
ChartGrammarCard.customMarks = () => registry.marks ?? {};

if (!customElements.get(CARD_TAG)) customElements.define(CARD_TAG, ChartGrammarCard);
page.customCards = page.customCards || [];
if (!page.customCards.some((k) => k.type === CARD_TAG)) {
  page.customCards.push({ type: CARD_TAG, name: CARD_TITLE, description: CARD_DESCRIPTION, documentationURL: DOCUMENTATION_URL });
}
