// Verifies a Google Identity Services ID token and requires a Rutgers email.
import { OAuth2Client } from 'google-auth-library';
import { allowedDomains, isRutgersEmail } from './auth.js';

const client = new OAuth2Client();
const MAX_CREDENTIAL_LENGTH = 10_000;

// RUThere's Google OAuth web client ID. It is public (the browser needs it too), so it is safe in code.
// Used when GOOGLE_CLIENT_ID is not set. An env value, even an empty one, wins over this.
export const DEFAULT_GOOGLE_CLIENT_ID = '718223446726-r0sagrntjgg2757ap3d72nc994lk1267.apps.googleusercontent.com';

export async function verifyScarletGoogleCredential(credential, clientId = process.env.GOOGLE_CLIENT_ID ?? DEFAULT_GOOGLE_CLIENT_ID) {
  if (!clientId) {
    const err = new Error('Google sign-in is not configured');
    err.status = 500;
    throw err;
  }
  if (typeof credential !== 'string' || !credential || credential.length > MAX_CREDENTIAL_LENGTH) {
    const err = new Error('Invalid Google credential');
    err.status = 400;
    throw err;
  }
  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    const err = new Error('Google authentication failed');
    err.status = 401;
    throw err;
  }
  const email = payload?.email?.trim().toLowerCase();
  if (!payload?.sub || !email) {
    const err = new Error('Google authentication failed');
    err.status = 401;
    throw err;
  }
  if (payload.email_verified !== true) {
    const err = new Error('Use a verified Rutgers email to sign in');
    err.status = 403;
    throw err;
  }
  if (!isRutgersEmail(email)) {
    const err = new Error(`Use your Rutgers email (${allowedDomains().map((d) => `…@${d}`).join(' or ')})`);
    err.status = 403;
    throw err;
  }
  return { googleSub: payload.sub, email, name: payload.name || email.split('@')[0] };
}
