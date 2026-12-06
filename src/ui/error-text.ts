// Error text for the card's error view, badge and header items.

/** Websocket rejections are often plain objects ({code, message}) or bare codes, not Errors. */
export function errorText(e: unknown): string {
  const o = (e ?? {}) as { message?: unknown; code?: unknown };
  return String(o.message ?? o.code ?? e);
}
