// Ratings: rate the people you rode with, after the ride leaves.
import { Router } from 'express';
import { requireUser } from '../lib/auth.js';
import { RATING_CONTEXTS, RATING_MESSAGES, decideRating, validateRating } from '../lib/ratings.js';

/** Who was on this trip or group, when it left, and a label. Null if it does not exist. */
async function loadContext(store, type, id) {
  if (type === 'trip') {
    const trip = await store.trips.findById(id);
    if (!trip) return null;
    const riders = await store.reservations.listRiders(trip.id);
    return { participantIds: [trip.posterId, ...riders], departsAt: trip.departsAt };
  }
  const group = await store.groups.findById(id);
  if (!group) return null;
  return { participantIds: group.members.map((m) => m.userId), departsAt: group.departureTime };
}

export function ratingsRouter(store) {
  const r = Router();
  const auth = requireUser(store);

  // Someone's average rating.
  r.get('/user/:userId', auth, async (req, res, next) => {
    try {
      res.json(await store.ratings.summary(req.params.userId));
    } catch (e) { next(e); }
  });

  // People I can rate on this ride, with any rating I already gave.
  r.get('/:type/:id', auth, async (req, res, next) => {
    try {
      const { type, id } = req.params;
      if (!RATING_CONTEXTS.includes(type)) return res.status(400).json({ error: 'Unknown ride type' });
      const ctx = await loadContext(store, type, id);
      if (!ctx) return res.status(404).json({ error: 'Not found' });
      if (!ctx.participantIds.includes(req.user.id)) return res.status(403).json({ error: RATING_MESSAGES.not_participant });
      const departed = Date.parse(ctx.departsAt) <= Date.now();
      const given = await store.ratings.listByRater(req.user.id, type, id);
      const people = [];
      for (const userId of ctx.participantIds.filter((p) => p !== req.user.id)) {
        const u = await store.users.findById(userId);
        const mine = given.find((g) => g.ratedId === userId);
        people.push({ userId, displayName: u?.displayName || 'A Rutgers student', stars: mine?.stars ?? null, comment: mine?.comment ?? '' });
      }
      res.json({ canRate: departed, people });
    } catch (e) { next(e); }
  });

  // Give or change a rating.
  r.post('/', auth, async (req, res, next) => {
    try {
      const { userId, contextType, contextId } = req.body ?? {};
      if (!RATING_CONTEXTS.includes(contextType)) return res.status(400).json({ error: 'Unknown ride type' });
      const { errors, comment } = validateRating(req.body);
      if (errors.length) return res.status(400).json({ errors });
      const ctx = await loadContext(store, contextType, String(contextId));
      if (!ctx) return res.status(404).json({ error: 'Not found' });
      const verdict = decideRating({ raterId: req.user.id, ratedId: String(userId), participantIds: ctx.participantIds, departsAt: ctx.departsAt });
      if (!verdict.ok) return res.status(verdict.reason === 'not_departed' ? 409 : 403).json({ error: RATING_MESSAGES[verdict.reason], reason: verdict.reason });
      await store.ratings.upsert({ raterId: req.user.id, ratedId: String(userId), contextType, contextId: String(contextId), stars: req.body.stars, comment });
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  return r;
}
