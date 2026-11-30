import { Router } from 'express';
import { verifyScarletGoogleCredential } from '../auth/google.js';

// Supply the same user persistence and session creation used by existing email-code auth.
export function createGoogleAuthRouter({ findOrCreateGoogleUser, establishSession, verifyCredential = verifyScarletGoogleCredential }) {
  if (typeof findOrCreateGoogleUser !== 'function' || typeof establishSession !== 'function') {
    throw new Error('Existing user and session adapters are required');
  }
  const router = Router();
  router.post('/google', async (req, res) => {
    try {
      const identity = await verifyCredential(req.body?.credential);
      const user = await findOrCreateGoogleUser(identity);
      await establishSession(req, res, user);
      return res.json({ user: { id: user.id, name: user.name, email: user.email } });
    } catch (err) {
      return res.status(err.status || 401).json({ error: err.status ? err.message : 'Google authentication failed' });
    }
  });
  return router;
}
