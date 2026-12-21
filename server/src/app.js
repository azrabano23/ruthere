// Builds the Express app separately so tests can use it without opening a port.
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { authRouter } from './routes/auth.js';
import { tripsRouter } from './routes/trips.js';
import { groupsRouter } from './routes/groups.js';
import { pickupSpotsRouter } from './routes/pickupSpots.js';
import { safetyRouter } from './routes/safety.js';
import { driversRouter } from './routes/drivers.js';
import { trustRouter } from './routes/trust.js';
import { ratingsRouter } from './routes/ratings.js';
import { isAllowedOrigin } from './lib/origins.js';

/** A readable message for any error, including Node's AggregateError (empty message, details in .errors). */
export function describeError(err) {
  if (err?.message) return err.message;
  const inner = Array.isArray(err?.errors) ? err.errors.map((e) => e?.message).filter(Boolean) : [];
  return inner.length ? inner.join('; ') : 'Server error';
}

export function createApp(store, deps = {}) {
  const app = express();
    app.use((req, _res, next) => {
    req.url = req.url.replace(/^\/api(?=\/|\?|$)/, '') || '/';
    next();
  });

  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)),
    credentials: true,
  }));

  app.use(express.json());
  app.use(cookieParser());

  // Touches the database so the health URL tells the truth about the whole stack.
  app.get('/health', async (_req, res) => {
    const db = await store.ping().then(() => 'ok').catch((e) => `unreachable: ${describeError(e)}`);
    res.status(db === 'ok' ? 200 : 503).json({ ok: db === 'ok', store: store.kind, db });
  });

  app.use('/auth', authRouter(store, deps));
  app.use('/trips', tripsRouter(store));
  app.use('/groups', groupsRouter(store));
  app.use('/pickup-spots', pickupSpotsRouter(store));
  app.use('/safety', safetyRouter(store));
  app.use('/drivers', driversRouter(store));
  app.use('/trust', trustRouter(store));
  app.use('/ratings', ratingsRouter(store));

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(err.status ?? 500).json({ error: describeError(err) });
  });

  return app;
}

