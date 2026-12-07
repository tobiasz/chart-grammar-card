// Error text for the card's error view, badge and header items.

// The codes of home-assistant-js-websocket (lib/errors.ts): it rejects with a bare code or with a result message.
const SOCKET_ERRORS: Readonly<Record<number, string>> = {
  1: 'Cannot connect to Home Assistant',
  2: 'Invalid authentication',
  3: 'Connection lost',
  4: 'Home Assistant host required',
  5: 'Cannot connect from HTTPS to HTTP',
  6: 'Invalid authentication callback',
};
// Nested `error`s followed at most (a failed result in a failed result), and the length of a dumped object.
const MAX_DEPTH = 3;
const MAX_LENGTH = 200;

/**
 * Text for whatever a promise rejects with. Websocket rejections are rarely Errors: a Home Assistant error
 * ({code, message}), a whole failed result ({type: 'result', success: false, error: {code, message}}: the commands
 * in flight when the connection drops), a bare code (3: the connection was lost) or text.
 */
export function errorText(e: unknown, depth = 0): string {
  if (e instanceof Error) return e.message || e.name;
  if (typeof e === 'number') return SOCKET_ERRORS[e] ?? String(e);
  if (!e || typeof e !== 'object') return String(e);
  const o = e as { message?: unknown; code?: unknown; error?: unknown };
  if (typeof o.message === 'string' && o.message) return o.message;
  if (o.error !== undefined && o.error !== null && depth < MAX_DEPTH) return errorText(o.error, depth + 1);
  if (typeof o.code === 'string' || typeof o.code === 'number') return errorText(o.code, depth + 1);
  return dump(e);
}

// An object with nothing to say for itself: its JSON, cut short, rather than "[object Object]".
function dump(e: object): string {
  try {
    const json = JSON.stringify(e);
    if (json && json !== '{}') return json.length > MAX_LENGTH ? `${json.slice(0, MAX_LENGTH - 1)}…` : json;
  } catch {
    // a cycle or a BigInt: fall through
  }
  return 'Unknown error';
}
