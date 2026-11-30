import { OAuth2Client } from 'google-auth-library';

const client = new OAuth2Client();
const SCARLET_DOMAIN = 'scarletmail.rutgers.edu';

export async function verifyScarletGoogleCredential(credential, clientId = process.env.GOOGLE_CLIENT_ID) {
  if (!clientId) throw new Error('Google OAuth client ID is not configured');
  if (typeof credential !== 'string' || credential.length > 10000) {
    const err = new Error('Invalid Google credential'); err.status = 400; throw err;
  }
  const ticket = await client.verifyIdToken({ idToken: credential, audience: clientId });
  const payload = ticket.getPayload();
  const email = payload?.email?.toLowerCase();
  if (!payload?.sub || payload.email_verified !== true || !email?.endsWith(`@${SCARLET_DOMAIN}`)) {
    const err = new Error('A verified Rutgers ScarletMail Google account is required');
    err.status = 403; throw err;
  }
  return { googleSub: payload.sub, email, name: payload.name || email.split('@')[0] };
}
