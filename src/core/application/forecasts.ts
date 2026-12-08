// Weather forecasts arrive by subscription, not by query. The feed keeps one subscription per (entity, type) the
// config needs, through the ForecastSource port, and the latest forecast of each for buildDatasets (its `latest`
// is a ForecastLookup). The card decides when: sync while attached and connected, close when detached, close and
// sync again when the connection comes back.

import type { ForecastKey, ForecastType } from '../domain/datasets.ts';
import type { ForecastItem, ForecastSource } from './ports.ts';

const idOf = (entity: string, type: ForecastType): string => `${entity}\u0000${type}`;

export class ForecastFeed {
  readonly #onUpdate: (key: ForecastKey) => void;
  readonly #onError: (error: unknown, key: ForecastKey) => void;
  /** Running subscriptions: the function that ends one, also the token its callbacks check. */
  readonly #active = new Map<string, () => void>();
  readonly #latest = new Map<string, readonly ForecastItem[]>();

  /** `onUpdate` after every forecast that arrives; `onError` when a subscription fails. */
  constructor(onUpdate: (key: ForecastKey) => void, onError: (error: unknown, key: ForecastKey) => void) {
    this.#onUpdate = onUpdate;
    this.#onError = onError;
  }

  /** Subscribes to every key not subscribed yet; ends the subscriptions (and forgets the forecasts) of other keys. */
  sync(source: ForecastSource, keys: readonly ForecastKey[]): void {
    const wanted = new Map(keys.map((k) => [idOf(k.entity, k.type), k]));
    for (const [id, unsubscribe] of this.#active) {
      if (wanted.has(id)) continue;
      this.#active.delete(id);
      unsubscribe();
    }
    for (const id of [...this.#latest.keys()]) if (!wanted.has(id)) this.#latest.delete(id);
    for (const [id, key] of wanted) if (!this.#active.has(id)) this.#subscribe(source, id, key);
  }

  /** Ends every subscription; the latest forecasts stay until a sync drops their keys. */
  close(): void {
    const active = [...this.#active.values()];
    this.#active.clear();
    for (const unsubscribe of active) unsubscribe();
  }

  /** Keys with a running subscription. */
  get subscribed(): number {
    return this.#active.size;
  }

  /** The latest forecast of the entity and type, or undefined before the first one. */
  readonly latest = (entity: string, type: ForecastType): readonly ForecastItem[] | undefined => this.#latest.get(idOf(entity, type));

  #subscribe(source: ForecastSource, id: string, key: ForecastKey): void {
    let unsubscribe: (() => void) | null = null;
    let ended = false;
    // The token of this subscription; ending it before the source has answered ends it as soon as it does.
    const token = (): void => {
      ended = true;
      unsubscribe?.();
    };
    // Callbacks of a subscription that is no longer the active one (ended, or replaced) do nothing.
    const current = (): boolean => this.#active.get(id) === token;
    this.#active.set(id, token);
    unsubscribe = source.subscribe(key.entity, key.type, (forecast) => {
      if (!current()) return;
      this.#latest.set(id, forecast);
      this.#onUpdate(key);
    }, (error) => {
      if (!current()) return;
      // A failed subscription is gone: the next sync tries again.
      this.#active.delete(id);
      this.#onError(error, key);
    });
    if (ended) unsubscribe();
  }
}
