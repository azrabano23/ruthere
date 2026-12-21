// Campus pickup spots used by the address picker. Anyone signed in can read them; admins edit the list.
import { Router } from 'express';
import { requireUser } from '../lib/auth.js';
import { isAdmin } from '../lib/drivers.js';
import { validateSpot } from '../lib/pickupSpots.js';

export function pickupSpotsRouter(store) {
  const r = Router();
  const adminOnly = (req, res, next) => (isAdmin(req.user) ? next() : res.status(403).json({ error: 'Admins only' }));

  r.get('/', async (_req, res, next) => {
    try { res.json(await store.pickupSpots.list()); } catch (e) { next(e); }
  });

  r.post('/', requireUser(store), adminOnly, async (req, res, next) => {
    try {
      const { spot, errors } = validateSpot(req.body);
      if (errors) return res.status(400).json({ errors });
      res.status(201).json(await store.pickupSpots.add(spot));
    } catch (e) { next(e); }
  });

  r.delete('/:id', requireUser(store), adminOnly, async (req, res, next) => {
    try {
      const removed = await store.pickupSpots.remove(req.params.id);
      res.status(removed ? 200 : 404).json(removed ? { ok: true } : { error: 'Spot not found' });
    } catch (e) { next(e); }
  });

  return r;
}
