// @tanstack/charts for the card tests: the real package except mountChart, which records hosts instead of mounting
// into a browser (test/card.test.js routes the import of @tanstack/charts in src/card.js here).

export * from '@tanstack/charts';

/** Every host mounted so far: {container, options, updates, destroyed, lateUpdates}. */
export const hosts = [];

export function mountChart(container, options) {
  const host = {
    container,
    options,
    updates: 0,
    lateUpdates: 0, // update() after destroy(): the real host ignores it, the card should never do it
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
