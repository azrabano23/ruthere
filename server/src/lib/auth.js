// Sign-in rules: which emails count as Rutgers, code generation and checking, session cookies.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

export const CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 30 * 1000; // wait between "Resend code" clicks

/**
 * Seconds until a new code may be sent for this record, 0 if allowed now.
 * The send time isn't stored, so it's worked out from the expiry.
 */
export function resendWaitSeconds(record, now = Date.now()) {
  if (!record) return 0;
  const sentAt = record.expiresAt - CODE_TTL_MS;
  return Math.max(0, Math.ceil((sentAt + RESEND_COOLDOWN_MS - now) / 1000));
}

export function allowedDomains() {
  return (process.env.ALLOWED_EMAIL_DOMAINS ?? 'rutgers.edu,scarletmail.rutgers.edu')
    .split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
}

export function isRutgersEmail(email, domains = allowedDomains()) {
  if (typeof email !== 'string') return false;
  const m = email.trim().toLowerCase().match(/^[^\s@]+@([^\s@]+)$/);
  if (!m) return false;
  const domain = m[1];
  return domains.some((d) => domain === d || domain.endsWith(`.${d}`));
}

export function generateCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashCode(code) {
  return crypto.createHash('sha256').update(code).digest('hex');
}

/**
 * Pure check of a stored code record against a submitted code.
 * Returns { ok: true } or { ok: false, reason: 'expired' | 'locked' | 'wrong' }.
 */
export function checkCode(record, submitted, now = Date.now()) {
  if (!record) return { ok: false, reason: 'wrong' };
  if (now > record.expiresAt) return { ok: false, reason: 'expired' };
  if (record.attempts >= MAX_ATTEMPTS) return { ok: false, reason: 'locked' };
  if (hashCode(String(submitted)) !== record.codeHash) return { ok: false, reason: 'wrong' };
  return { ok: true };
}

export function signSession(user) {
  return jwt.sign({ sub: user.id, email: user.email }, process.env.SESSION_SECRET ?? 'dev-secret', { expiresIn: '30d' });
}

/** Cookie flags shared by email-code verify and Google sign-in. */
export function sessionCookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  return { httpOnly: true, sameSite: isProduction ? 'none' : 'lax', secure: isProduction, maxAge: 30 * 24 * 3600 * 1000 };
}

export function setSessionCookie(res, user) {
  res.cookie('session', signSession(user), sessionCookieOptions());
}

export const SOCKET_TOKEN_TTL = '5m';

/** Short-lived token the browser hands to the live-update socket (the session cookie can't reach Render directly). */
export function signSocketToken(user) {
  return jwt.sign({ sub: user.id, purpose: 'socket' }, process.env.SESSION_SECRET ?? 'dev-secret', { expiresIn: SOCKET_TOKEN_TTL });
}

/** The token's payload when it is a valid, unexpired socket token; otherwise null. */
export function verifySocketToken(token) {
  try {
    const payload = jwt.verify(String(token), process.env.SESSION_SECRET ?? 'dev-secret');
    return payload?.purpose === 'socket' && payload.sub ? payload : null;
  } catch { return null; }
}

export function requireUser(store) {
  return async (req, res, next) => {
    try {
      const token = req.cookies?.session;
      if (!token) return res.status(401).json({ error: 'Sign in first' });
      const payload = jwt.verify(token, process.env.SESSION_SECRET ?? 'dev-secret');
      const user = await store.users.findById(payload.sub);
      if (!user) return res.status(401).json({ error: 'Sign in first' });
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: 'Sign in first' });
    }
  };
}
