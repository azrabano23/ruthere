// Trips: post, list, detail, request and give up a seat, cancel. All routes need a signed-in user.
import { Router } from 'express';
import { requireUser } from '../lib/auth.js';
import { validateTrip, canCancel } from '../lib/trips.js';
import { RESERVATION_MESSAGES } from '../lib/reservations.js';
import { hideBlocked, isSuspended, suspendedMessage } from '../lib/trust.js';
import { hiddenIdsFor, recordLeave } from './trust.js';
import { publish } from '../lib/events.js';
import { findMatches } from '../lib/matching.js';

export function tripsRouter(store) {
  const r = Router();

  // Search is registered before /:id so "search" is never treated as a trip ID.
  r.get('/search', requireUser(store), async (req, res, next) => {
    try {
      const coordinates = ['originLat', 'originLng', 'destLat', 'destLng'];
      const values = coordinates.map((key) => {
        const value = req.query[key];
        return typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
      });
      const [originLat, originLng, destLat, destLng] = values;
      const departsAt = req.query.departsAt;
      const now = Date.now();
      if (values.some((n) => !Number.isFinite(n)) ||
          Math.abs(originLat) > 90 || Math.abs(destLat) > 90 ||
          Math.abs(originLng) > 180 || Math.abs(destLng) > 180 ||
          typeof departsAt !== 'string' || !Number.isFinite(Date.parse(departsAt)) || Date.parse(departsAt) <= now) {
        return res.status(400).json({ error: 'Choose valid pickup and destination coordinates and a future departure time.' });
      }
      const visible = hideBlocked(await store.trips.listUpcoming(), await hiddenIdsFor(store, req.user.id));
      const candidates = await Promise.all(visible.map(async (trip) => ({
        ...trip, reservedCount: await store.reservations.countForTrip(trip.id),
      })));
      const matches = findMatches({
        requesterId: req.user.id, origin: { lat: originLat, lng: originLng },
        destination: { lat: destLat, lng: destLng }, departsAt,
      }, candidates, now);
      res.json(await Promise.all(matches.map(async (trip) => ({
        ...trip, seatsLeft: Math.max(0, trip.seats - trip.reservedCount),
        posterName: (await store.users.findById(trip.posterId))?.displayName || 'Rutgers driver',
      }))));
    } catch (e) { next(e); }
  });

  // Upcoming trips, soonest first, minus trips from anyone you blocked or who blocked you
  r.get('/', requireUser(store), async (req, res, next) => {
    try { res.json(hideBlocked(await store.trips.listUpcoming(), await hiddenIdsFor(store, req.user.id))); } catch (e) { next(e); }
  });

  // Post a trip: approved drivers only, within approved passenger capacity.
  r.post('/', requireUser(store), async (req, res, next) => {
    try {
      const application = await store.driverApplications.latestForUser(req.user.id);
      if (!req.user.isDriverApproved || application?.status !== 'approved') return res.status(403).json({ error: 'Apply and get approved before posting a trip' });
      const errors = validateTrip(req.body);
      if (req.body.seats > application.seatsAvailable) errors.push(`Your approved car has only ${application.seatsAvailable} passenger seats`);
      if (errors.length) return res.status(400).json({ errors });
      const { origin, destination, departsAt, seats, pricePerSeatCents = null, notes = '' } = req.body;
      const trip = await store.trips.create({
        posterId: req.user.id, origin, destination,
        departsAt: new Date(departsAt).toISOString(), seats, pricePerSeatCents, notes: String(notes).slice(0, 280),
      });
      res.status(201).json(trip);
    } catch (e) { next(e); }
  });

  // Trips I posted
  r.get('/mine', requireUser(store), async (req, res, next) => {
    try { res.json(await store.trips.listByPoster(req.user.id)); } catch (e) { next(e); }
  });

  r.get('/earnings', requireUser(store), async (req,res,next) => {
    try { res.json({ earningsCents: await store.reservations.earnings(req.user.id) }); } catch(e) { next(e); }
  });
  r.post('/:id/payment', requireUser(store), async (req,res,next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      if (!trip) return res.status(404).json({error:'Trip not found'});
      const driver = trip.posterId === req.user.id;
      const riderId = driver ? req.body.riderId : req.user.id;
      if (!riderId || !(await store.reservations.has(trip.id,riderId))) return res.status(403).json({error:'Reservation required'});
      if (!trip.pricePerSeatCents) return res.status(400).json({error:'No fixed fare for this seat'});
      const from = driver ? 'paid' : 'unpaid', to = driver ? 'received' : 'paid';
      if (!(await store.reservations.markPayment(trip.id,riderId,from,to))) return res.status(409).json({error:'Payment is not in the required state'});
      res.json({paymentStatus:to});
    } catch(e) { next(e); }
  });
  r.get('/:id', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      if (!trip) return res.status(404).json({ error: 'Not found' });
      const [poster, riderIds, hidden] = await Promise.all([
        store.users.findById(trip.posterId),
        store.reservations.listRiders(trip.id),
        hiddenIdsFor(store, req.user.id),
      ]);
      const joined = riderIds.includes(req.user.id);
      const onTrip = joined || trip.posterId === req.user.id;
      // Blocked either way: the trip is hidden, unless you're already on it (you still need the safety panel).
      if (hidden.has(trip.posterId) && !onTrip) return res.status(404).json({ error: 'Not found' });
      // Only people on the trip see who else is on it, so they can report or block someone.
      const people = onTrip
        ? await Promise.all([trip.posterId, ...riderIds].filter((id) => id !== req.user.id).map(async (id) => ({
            id, displayName: (id === trip.posterId ? poster : await store.users.findById(id))?.displayName || 'A Rutgers student', role: id === trip.posterId ? 'driver' : 'rider',
          })))
        : [];
      res.json({ ...trip, posterName: poster?.displayName ?? null, seatsLeft: trip.seats - riderIds.length, joined, people, paymentStatus: joined ? await store.reservations.paymentStatus(trip.id, req.user.id) : null, seatPayments: trip.posterId === req.user.id ? await Promise.all(riderIds.map(async id => ({ riderId:id, status:await store.reservations.paymentStatus(trip.id,id), name:(await store.users.findById(id))?.displayName || "Rider" }))) : [] });
    } catch (e) { next(e); }
  });

  // Request a seat. Exactly one rider can win the last seat, even if many click at once.
  r.post('/:id/request', requireUser(store), async (req, res, next) => {
    try {
      if (isSuspended(req.user)) return res.status(403).json({ error: suspendedMessage(req.user.suspendedUntil), reason: 'suspended' });
      const trip = await store.trips.findById(req.params.id);
      if (trip) {
        const hidden = await hiddenIdsFor(store, req.user.id);
        const others = [trip.posterId, ...(await store.reservations.listRiders(trip.id))];
        if (others.some((id) => hidden.has(id))) return res.status(409).json({ error: "You can't join this trip", reason: 'blocked' });
      }
      const verdict = await store.reservations.reserve(req.params.id, req.user.id);
      if (!verdict.ok) {
        const status = verdict.reason === 'not_found' ? 404 : 409;
        return res.status(status).json({ error: RESERVATION_MESSAGES[verdict.reason], reason: verdict.reason });
      }
      const seatsLeft = (await store.trips.findById(req.params.id)).seats - (await store.reservations.countForTrip(req.params.id));
      publish('seat_taken', { tripId: req.params.id, seatsLeft, by: req.user.displayName || 'A rider' });
      res.status(201).json({ ok: true, seatsLeft });
    } catch (e) { next(e); }
  });

  // Give up my seat. Frees it for the next rider.
  r.delete('/:id/request', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      if (!trip) return res.status(404).json({ error: 'Not found' });
      const released = await store.reservations.release(trip.id, req.user.id);
      if (!released) return res.status(404).json({ error: "You don't have a seat on this trip" });
      const seatsLeft = trip.seats - (await store.reservations.countForTrip(trip.id));
      // Less than an hour before departure counts as a late cancel (use case 6).
      const standing = await recordLeave(store, req.user.id, trip.departsAt, { tripId: trip.id });
      publish('seat_released', { tripId: trip.id, seatsLeft, by: req.user.displayName || 'A rider' });
      res.json({ ok: true, seatsLeft, ...standing });
    } catch (e) { next(e); }
  });

  // Cancel a trip I posted
  r.delete('/:id', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      if (!trip) return res.status(404).json({ error: 'Not found' });
      if (!canCancel(trip, req.user)) return res.status(403).json({ error: 'Only the poster can cancel this trip' });
      // Tell every rider before the trip disappears (use case 3).
      const riderIds = await store.reservations.listRiders(trip.id);
      await store.trips.delete(trip.id);
      publish('trip_cancelled', { tripId: trip.id, userIds: riderIds, route: `${trip.origin.label} → ${trip.destination.label}`, departsAt: trip.departsAt });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  return r;
}
