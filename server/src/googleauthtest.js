import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createGoogleAuthRouter } from '../routes/googleAuth.js';

function makeApp(verifyCredential) {
  const app = express();
  app.use(express.json());
  const findOrCreateGoogleUser = vi.fn(async identity => ({ id: 'u1', ...identity }));
  const establishSession = vi.fn(async (_req, res) => res.cookie('session', 'test-session', { httpOnly: true, sameSite: 'lax' }));
  app.use('/api/auth', createGoogleAuthRouter({ findOrCreateGoogleUser, establishSession, verifyCredential }));
  return { app, findOrCreateGoogleUser, establishSession };
}

describe('POST /api/auth/google', () => {
  it('creates a session after successful verification', async () => {
    const verifyCredential = vi.fn(async () => ({ googleSub: 'google-123', email: 'student@scarletmail.rutgers.edu', name: 'Student' }));
    const { app, establishSession } = makeApp(verifyCredential);
    const response = await request(app).post('/api/auth/google').send({ credential: 'fake-google-token' });
    expect(response.status).toBe(200);
    expect(establishSession).toHaveBeenCalledOnce();
    expect(response.headers['set-cookie']).toBeDefined();
  });
  it('rejects a token when verifier rejects it', async () => {
    const verifyCredential = vi.fn(async () => { const err = new Error('ScarletMail required'); err.status = 403; throw err; });
    const { app, establishSession } = makeApp(verifyCredential);
    const response = await request(app).post('/api/auth/google').send({ credential: 'fake-google-token' });
    expect(response.status).toBe(403);
    expect(establishSession).not.toHaveBeenCalled();
  });
});
