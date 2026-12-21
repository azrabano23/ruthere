// Group chat rules: who may talk and what a message looks like. No database, so it is easy to test.
export const MAX_MESSAGE_LENGTH = 500;

/** Trims the text and checks it. Returns { ok: true, text } or { ok: false, error }. */
export function validateMessage(input) {
  const text = typeof input === 'string' ? input.trim() : '';
  if (!text) return { ok: false, error: 'Write a message first' };
  if (text.length > MAX_MESSAGE_LENGTH) return { ok: false, error: `Messages can be up to ${MAX_MESSAGE_LENGTH} characters` };
  return { ok: true, text };
}
