import { createApp } from '../src/app.js';
import { createStore } from '../src/db/store.js';
import { verifyScarletGoogleCredential } from '../src/lib/google.js';

describe('POST /auth/google', () => {
  let store, server, base, savedClientId;
  const email = 'student@scarletmail.rutgers.edu';
  const identity = { googleSub: 'google-123', email, name: 'Student' };

  beforeEach(async () => {
    delete process.env.DATABASE_URL;
    savedClientId = process.env.GOOGLE_CLIENT_ID;
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id';
    store = await createStore();
  });

  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = null;
    if (savedClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = savedClientId;
  });

  async function listen(verifyGoogleCredential) {
    server = createApp(store, verifyGoogleCredential ? { verifyGoogleCredential } : {}).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }

  function post(body, extra = {}) {
    return fetch(`${base}/auth/google`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...extra.headers },
      body: JSON.stringify(body),
    });
  }

  function cookieFrom(res) {
    const set = res.headers.get('set-cookie');
    return set ? set.split(';')[0] : '';
  }

  it('creates a user, returns { user, isNew: true }, and sets a session that works on GET /auth/me', async () => {
    await listen(async () => identity);
    const res = await post({ credential: 'fake-google-token' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.isNew).toBeTrue();
    expect(body.user.email).toBe(email);
    expect(body.user.displayName).toBeNull();
    expect(body.user.id).toBeTruthy();
    const me = await fetch(`${base}/auth/me`, { headers: { cookie: cookieFrom(res) } });
    expect(me.status).toBe(200);
    expect((await me.json()).user.id).toBe(body.user.id);
  });

  it('signing in again returns the same user with isNew false', async () => {
    await listen(async () => identity);
    const first = await (await post({ credential: 'fake-google-token' })).json();
    const res = await post({ credential: 'fake-google-token' });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.isNew).toBeFalse();
    expect(body.user.id).toBe(first.user.id);
  });

  it('links an existing email-code user instead of duplicating', async () => {
    const existing = await store.users.create({ email });
    await listen(async () => identity);
    const res = await post({ credential: 'fake-google-token' });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.isNew).toBeFalse();
    expect(body.user.id).toBe(existing.id);
    expect((await store.users.findByGoogleSub(identity.googleSub)).id).toBe(existing.id);
    expect((await store.users.findByEmail(email)).id).toBe(existing.id);
  });

  it('rejects a non-ScarletMail email with 403', async () => {
    await listen(async () => {
      const err = new Error('Use your Rutgers email (…@scarletmail.rutgers.edu)');
      err.status = 403;
      throw err;
    });
    const res = await post({ credential: 'fake-google-token' });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Rutgers/i);
  });

  it('rejects an unverified email with 403', async () => {
    await listen(async () => {
      const err = new Error('Use a verified Rutgers email to sign in');
      err.status = 403;
      throw err;
    });
    const res = await post({ credential: 'fake-google-token' });
    expect(res.status).toBe(403);
  });

  it('returns 401 when the verifier fails', async () => {
    await listen(async () => { throw new Error('token expired'); });
    const res = await post({ credential: 'fake-google-token' });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('Google authentication failed');
  });

  it('returns 400 when the credential is missing', async () => {
    await listen(verifyScarletGoogleCredential);
    const res = await post({});
    expect(res.status).toBe(400);
  });

  it('returns 500 when GOOGLE_CLIENT_ID is set but empty', async () => {
    process.env.GOOGLE_CLIENT_ID = '';
    await listen(verifyScarletGoogleCredential);
    const res = await post({ credential: 'fake-google-token' });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Google sign-in is not configured');
  });
});
