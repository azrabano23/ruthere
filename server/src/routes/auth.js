// Sign-in with a one-time code emailed to a Rutgers address, plus the current user's profile.
import { isAdmin } from '../lib/drivers.js';
import { Router } from 'express';
import { allowedDomains, isRutgersEmail, generateCode, hashCode, checkCode, setSessionCookie, signSocketToken, requireUser, resendWaitSeconds, CODE_TTL_MS } from '../lib/auth.js';
import { sendCode } from '../lib/email.js';
import { isEmailish } from '../lib/safety.js';
import { verifyScarletGoogleCredential } from '../lib/google.js';

// The browser shows the Admin page only to admins; the server still checks every admin route.
const withAdmin = (user) => (user ? { ...user, isAdmin: isAdmin(user) } : user);

export function authRouter(store, { verifyGoogleCredential = verifyScarletGoogleCredential } = {}) {
  const r = Router();

  // Step 1: request a six-digit code
  r.post('/request-code', async (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!isRutgersEmail(email)) return res.status(400).json({ error: `Use your Rutgers email (${allowedDomains().map((d) => `…@${d}`).join(' or ')})` });
      const wait = resendWaitSeconds(await store.codes.get(email));
      if (wait > 0) return res.status(429).json({ error: `Wait ${wait}s before asking for another code`, retryAfterSeconds: wait });
      const code = generateCode();
      // Send before saving, so a failed send doesn't start the cooldown or replace a code that still works.
      await sendCode(email, code);
      await store.codes.upsert(email, { codeHash: hashCode(code), expiresAt: Date.now() + CODE_TTL_MS, attempts: 0 });
      res.json({ ok: true, expiresInSeconds: CODE_TTL_MS / 1000 });
    } catch (e) { next(e); }
  });

  // Step 2: verify it, create the account if new, set the session cookie
  r.post('/verify', async (req, res, next) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const code = String(req.body?.code ?? '').trim();
      const record = await store.codes.get(email);
      const result = checkCode(record, code);
      if (!result.ok) {
        if (result.reason === 'wrong' && record) await store.codes.bumpAttempts(email);
        const msg = { expired: 'Code expired, request a new one', locked: 'Too many tries, request a new one', wrong: 'Wrong code' }[result.reason];
        return res.status(400).json({ error: msg, reason: result.reason });
      }
      await store.codes.delete(email);
      let user = await store.users.findByEmail(email);
      let isNew = false;
      if (!user) { user = await store.users.create({ email }); isNew = true; }
      setSessionCookie(res, user);
      res.json({ user: withAdmin(user), isNew });
    } catch (e) { next(e); }
  });

  // Google ID token: same session cookie and { user, isNew } shape as /verify.
  r.post('/google', async (req, res, next) => {
    try {
      let identity;
      try {
        identity = await verifyGoogleCredential(req.body?.credential);
      } catch (e) {
        if (e.status) return res.status(e.status).json({ error: e.message });
        return res.status(401).json({ error: 'Google authentication failed' });
      }
      let user = await store.users.findByGoogleSub(identity.googleSub);
      let isNew = false;
      if (!user) {
        user = await store.users.findByEmail(identity.email);
        if (user) user = await store.users.linkGoogle(user.id, identity.googleSub);
        else {
          user = await store.users.create({ email: identity.email, googleSub: identity.googleSub });
          isNew = true;
        }
      }
      setSessionCookie(res, user);
      res.json({ user: withAdmin(user), isNew });
    } catch (e) { next(e); }
  });

  r.get('/me', requireUser(store), (req, res) => res.json({ user: withAdmin(req.user) }));

  // Token for the live-update socket, which connects straight to the API host.
  r.get('/socket-token', requireUser(store), (req, res) => res.json({ token: signSocketToken(req.user) }));

  r.patch('/me', requireUser(store), async (req, res, next) => {
    try {
      const { displayName, paymentHandle, emergencyContactName, emergencyContactPhone } = req.body ?? {};
      const emergencyContactEmail = req.body?.emergencyContactEmail === undefined ? undefined : String(req.body.emergencyContactEmail).trim().toLowerCase();
      if (!isEmailish(emergencyContactEmail)) return res.status(400).json({ error: "That emergency contact email doesn't look right" });
      const user = await store.users.update(req.user.id, { displayName, paymentHandle, emergencyContactName, emergencyContactPhone, emergencyContactEmail });
      res.json({ user: withAdmin(user) });
    } catch (e) { next(e); }
  });

  r.post('/signout', (_req, res) => { res.clearCookie('session'); res.json({ ok: true }); });
  return r;
}
