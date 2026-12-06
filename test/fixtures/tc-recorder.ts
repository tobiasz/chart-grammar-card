// @tanstack/charts for the card tests: the real package except mountChart, which records hosts instead of mounting
// into a browser (test/ui/card.test.ts routes the import of @tanstack/charts in src/ui/card.ts here).

export * from '@tanstack/charts';

interface Container {
  textContent: unknown;
  replaceChildren(): void;
}

export interface RecordedHost {
  container: Container;
  options: unknown;
  updates: number;
  /** update() after destroy(): the real host ignores it, the card should never do it. */
  lateUpdates: number;
  destroyed: boolean;
  update(next: unknown): void;
  getScene(): null;
  destroy(): void;
}

/** Every host mounted so far. */
export const hosts: RecordedHost[] = [];

export function mountChart(container: Container, options: unknown): RecordedHost {
  const host: RecordedHost = {
    container,
    options,
    updates: 0,
    lateUpdates: 0,
    destroyed: false,
    update(next) {
      if (host.destroyed) host.lateUpdates += 1;
      else {
        host.options = next;
        host.updates += 1;
      }
    },
    getScene() {
      return null;
    },
    // Like the real host: idempotent, clears the container.
    destroy() {
      if (host.destroyed) return;
      host.destroyed = true;
      container.replaceChildren();
    },
  };
  container.textContent = '[chart]';
  hosts.push(host);
  return host;
}
