
// Trips: post, list, detail, request and give up a seat,
// payments, earnings, suggested pricing, and cancellation.
// All routes need a signed-in user.

import { Router } from 'express';
import { requireUser } from '../lib/auth.js';
import { validateTrip, canCancel, decideFinishTrip, TRIP_MESSAGES } from '../lib/trips.js';
import { RESERVATION_MESSAGES } from '../lib/reservations.js';
import { hideBlocked, isSuspended, suspendedMessage } from '../lib/trust.js';
import { hiddenIdsFor, recordLeave } from './trust.js';
import { publish } from '../lib/events.js';
import { findMatches } from '../lib/matching.js';
import { venmoLink } from '../lib/groupPayments.js';

import {
  validateSeatPrice,
  suggestPriceCents,
  getMinSeatPriceCents,
  getMaxSeatPriceCents,
  getServiceFeeCents,
  calculateRiderTotalCents,
} from '../lib/pricing.js';

// Include transparent pricing information in trip responses.
function withPricing(trip) {
  const fare = trip.pricePerSeatCents;
  const hasFare = Number.isSafeInteger(fare) && fare >= 0;
  const fee = hasFare ? getServiceFeeCents() : null;

  return {
    ...trip,
    driverFareCents: hasFare ? fare : null,
    serviceFeeCents: fee,
    totalPerRiderCents: hasFare ? fare + fee : null,
  };
}

export function tripsRouter(store) {
  const r = Router();

  // Get current pricing configuration.
  r.get('/pricing', requireUser(store), (req, res, next) => {
    try {
      res.json({
        minSeatPriceCents: getMinSeatPriceCents(),
        maxSeatPriceCents: getMaxSeatPriceCents(),
        serviceFeeCents: getServiceFeeCents(),
      });
    } catch (e) {
      next(e);
    }
  });

  // Calculate suggested driver fare and service fee.
  r.post('/suggest-price', requireUser(store), (req, res, next) => {
    try {
      const { origin, destination, seats } = req.body;

      const validPoint = (p) =>
        p &&
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lng) <= 180;

      if (
        !validPoint(origin) ||
        !validPoint(destination) ||
        !Number.isInteger(seats) ||
        seats < 1 ||
        seats > 7
      ) {
        return res.status(400).json({
          error: 'Invalid route or seat count',
        });
      }

      const suggestedPriceCents = suggestPriceCents(
        origin,
        destination,
        seats
      );

      res.json({
        suggestedPriceCents,
        minSeatPriceCents: getMinSeatPriceCents(),
        maxSeatPriceCents: getMaxSeatPriceCents(),
        serviceFeeCents: getServiceFeeCents(),

        totalPerRiderCents:
          calculateRiderTotalCents(suggestedPriceCents),
      });

    } catch (e) {
      next(e);
    }
  });

  // Search is registered before /:id.
  r.get('/search', requireUser(store), async (req, res, next) => {
    try {
      const coordinates = [
        'originLat',
        'originLng',
        'destLat',
        'destLng',
      ];

      const values = coordinates.map((key) => {
        const value = req.query[key];

        return typeof value === 'string' && value.trim() !== ''
          ? Number(value)
          : NaN;
      });

      const [originLat, originLng, destLat, destLng] = values;

      const departsAt = req.query.departsAt;
      const now = Date.now();

      if (
        values.some((n) => !Number.isFinite(n)) ||
        Math.abs(originLat) > 90 ||
        Math.abs(destLat) > 90 ||
        Math.abs(originLng) > 180 ||
        Math.abs(destLng) > 180 ||
        typeof departsAt !== 'string' ||
        !Number.isFinite(Date.parse(departsAt)) ||
        Date.parse(departsAt) <= now
      ) {
        return res.status(400).json({
          error:
            'Choose valid pickup and destination coordinates and a future departure time.',
        });
      }

      const visible = hideBlocked(
        await store.trips.listUpcoming(),
        await hiddenIdsFor(store, req.user.id)
      );

      const candidates = await Promise.all(
        visible.map(async (trip) => ({
          ...trip,
          reservedCount:
            await store.reservations.countForTrip(trip.id),
        }))
      );

      const matches = findMatches(
        {
          requesterId: req.user.id,
          origin: {
            lat: originLat,
            lng: originLng,
          },
          destination: {
            lat: destLat,
            lng: destLng,
          },
          departsAt,
        },
        candidates,
        now
      );

      res.json(
        await Promise.all(
          matches.map(async (trip) => ({
            ...withPricing(trip),

            seatsLeft: Math.max(
              0,
              trip.seats - trip.reservedCount
            ),

            posterName:
              (await store.users.findById(trip.posterId))
                ?.displayName || 'Rutgers driver',
          }))
        )
      );

    } catch (e) {
      next(e);
    }
  });

  // Upcoming trips, excluding blocked users.
  r.get('/', requireUser(store), async (req, res, next) => {
    try {
      const trips = hideBlocked(
        await store.trips.listUpcoming(),
        await hiddenIdsFor(store, req.user.id)
      );

      res.json(trips.map(withPricing));

    } catch (e) {
      next(e);
    }
  });

  // Post a trip: approved drivers only.
  r.post('/', requireUser(store), async (req, res, next) => {
    try {
      const application =
        await store.driverApplications.latestForUser(
          req.user.id
        );

      if (
        !req.user.isDriverApproved ||
        application?.status !== 'approved'
      ) {
        return res.status(403).json({
          error: 'Apply and get approved before posting a trip',
        });
      }

      const errors = validateTrip(req.body);

      // Enforce minimum and maximum driver fare.
      const priceError = validateSeatPrice(
        req.body.pricePerSeatCents
      );

      if (priceError) {
        errors.push(priceError);
      }

      // Preserve approved vehicle capacity.
      if (req.body.seats > application.seatsAvailable) {
        errors.push(
          `Your approved car has only ${application.seatsAvailable} passenger seats`
        );
      }

      if (errors.length) {
        return res.status(400).json({ errors });
      }

      const {
        origin,
        destination,
        departsAt,
        seats,
        pricePerSeatCents,
        notes = '',
        requireApproval = false,
      } = req.body;

      const trip = await store.trips.create({
        posterId: req.user.id,
        origin,
        destination,
        departsAt: new Date(departsAt).toISOString(),
        seats,
        pricePerSeatCents,
        notes: String(notes).slice(0, 280),
        requireApproval: requireApproval === true,
      });

      res.status(201).json(withPricing(trip));

    } catch (e) {
      next(e);
    }
  });

  // Trips I posted.
  r.get('/mine', requireUser(store), async (req, res, next) => {
    try {
      const trips = await store.trips.listByPoster(
        req.user.id
      );

      res.json(trips.map(withPricing));

    } catch (e) {
      next(e);
    }
  });

  // Driver earnings exclude the RUThere service fee.
  r.get('/earnings', requireUser(store), async (req, res, next) => {
    try {
      res.json({
        earningsCents:
          await store.reservations.earnings(req.user.id),
      });

    } catch (e) {
      next(e);
    }
  });

  // Rider reports payment.
  // Driver confirms that payment was received.
  r.post('/:id/payment', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(
        req.params.id
      );

      if (!trip) {
        return res.status(404).json({
          error: 'Trip not found',
        });
      }

      const driver = trip.posterId === req.user.id;

      const riderId = driver
        ? req.body?.riderId
        : req.user.id;

      if (
        !riderId ||
        !(await store.reservations.has(trip.id, riderId))
      ) {
        return res.status(403).json({
          error: 'Reservation required',
        });
      }

      if (!trip.pricePerSeatCents) {
        return res.status(400).json({
          error: 'No fixed fare for this seat',
        });
      }

      if (!driver && (await store.reservations.status(trip.id, riderId)) === 'pending') {
        return res.status(409).json({ error: 'The driver has to accept your request before you pay', reason: 'pending' });
      }

      const from = driver ? 'paid' : 'unpaid';
      const to = driver ? 'received' : 'paid';

      const updated =
        await store.reservations.markPayment(
          trip.id,
          riderId,
          from,
          to
        );

      if (!updated) {
        return res.status(409).json({
          error: 'Payment is not in the required state',
        });
      }

      res.json({
        paymentStatus: to,
      });

    } catch (e) {
      next(e);
    }
  });

  // Report payment of the RUThere service fee.
r.post('/:id/service-fee', requireUser(store), async (req, res, next) => {
  try {
    const trip = await store.trips.findById(req.params.id);

    if (!trip) {
      return res.status(404).json({
        error: 'Trip not found'
      });
    }

    if (
      trip.pricePerSeatCents == null ||
      !venmoLink(
        process.env.RUTHERE_VENMO_HANDLE,
        getServiceFeeCents()
      )
    ) {
      return res.status(400).json({
        error: 'Service fee payment is unavailable'
      });
    }

    const updated = await store.reservations.reportFee(
      trip.id,
      req.user.id
    );

    if (!updated) {
      return res.status(403).json({
        error: 'Reservation required'
      });
    }

    res.json({
      feeStatus: 'reported'
    });

  } catch (e) {
    next(e);
  }
});

  // Trip details and payment information.
  r.get('/:id', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(
        req.params.id
      );

      if (!trip) {
        return res.status(404).json({
          error: 'Not found',
        });
      }

      const [poster, riderIds, hidden] =
        await Promise.all([
          store.users.findById(trip.posterId),
          store.reservations.listRiders(trip.id),
          hiddenIdsFor(store, req.user.id),
        ]);

      const joined = riderIds.includes(req.user.id);
      const myStatus = joined ? await store.reservations.status(trip.id, req.user.id) : null;

      const onTrip =
        joined || trip.posterId === req.user.id;

      // Preserve blocked-user restrictions.
      if (hidden.has(trip.posterId) && !onTrip) {
        return res.status(404).json({
          error: 'Not found',
        });
      }

      // Only trip participants can see other participants.
      const people = onTrip
        ? await Promise.all(
            [trip.posterId, ...riderIds]
              .filter((id) => id !== req.user.id)
              .map(async (id) => ({
                id,
                displayName:
                  (
                    id === trip.posterId
                      ? poster
                      : await store.users.findById(id)
                  )?.displayName || 'A Rutgers student',

                role:
                  id === trip.posterId
                    ? 'driver'
                    : 'rider',
              }))
          )
        : [];

      // Rider sees their own payment status.
      const paymentStatus = joined
        ? await store.reservations.paymentStatus(
            trip.id,
            req.user.id
          )
        : null;

      // Driver sees all rider payment statuses.
      const seatPayments =
        trip.posterId === req.user.id
          ? await Promise.all(
              riderIds.map(async (id) => ({
                riderId: id,

                status:
                  await store.reservations.paymentStatus(
                    trip.id,
                    id
                  ),

                seatStatus: await store.reservations.status(trip.id, id),

                name:
                  (await store.users.findById(id))
                    ?.displayName || 'Rider',
              }))
            )
          : [];

      res.json({
        ...withPricing(trip),
        posterName: poster?.displayName ?? null,
        posterRating: await store.ratings.summary(trip.posterId),
        myStatus,
        seatsLeft: trip.seats - riderIds.length,
        joined,
        people,
        paymentStatus,
seatPayments,

driverPaymentLink: joined
  ? venmoLink(
      poster?.paymentHandle,
      trip.pricePerSeatCents
    )
  : null,

serviceFeeLink: joined && trip.pricePerSeatCents != null
  ? venmoLink(
      process.env.RUTHERE_VENMO_HANDLE,
      getServiceFeeCents()
    )
  : null,

feeStatus: joined
  ? await store.reservations.feeStatus(
      trip.id,
      req.user.id
    )
  : null,
      });

    } catch (e) {
      next(e);
    }
  });

  // Request a seat.
  r.post('/:id/request', requireUser(store), async (req, res, next) => {
    try {
      if (isSuspended(req.user)) {
        return res.status(403).json({
          error: suspendedMessage(
            req.user.suspendedUntil
          ),
          reason: 'suspended',
        });
      }

      const trip = await store.trips.findById(
        req.params.id
      );

      if (trip) {
        const hidden = await hiddenIdsFor(
          store,
          req.user.id
        );

        const others = [
          trip.posterId,
          ...(await store.reservations.listRiders(
            trip.id
          )),
        ];

        if (others.some((id) => hidden.has(id))) {
          return res.status(409).json({
            error: "You can't join this trip",
            reason: 'blocked',
          });
        }
      }

      const verdict = await store.reservations.reserve(
        req.params.id,
        req.user.id
      );

      if (!verdict.ok) {
        const status =
          verdict.reason === 'not_found' ? 404 : 409;

        return res.status(status).json({
          error: RESERVATION_MESSAGES[verdict.reason],
          reason: verdict.reason,
        });
      }

      const updatedTrip =
        await store.trips.findById(req.params.id);

      // A driver who wants to approve riders gets each request as "pending"; the seat is held meanwhile.
      const status = updatedTrip.requireApproval ? 'pending' : 'confirmed';
      if (status === 'pending') {
        await store.reservations.setStatus(req.params.id, req.user.id, 'pending');
        publish('seat_request', { tripId: req.params.id, userIds: [updatedTrip.posterId], by: req.user.displayName || 'A rider' });
      }

      const seatsLeft =
        updatedTrip.seats -
        (await store.reservations.countForTrip(
          req.params.id
        ));

      publish('seat_taken', {
        tripId: req.params.id,
        seatsLeft,
        by: req.user.displayName || 'A rider',
      });

      res.status(201).json({
        ok: true,
        seatsLeft,
        status,
      });

    } catch (e) {
      next(e);
    }
  });

  // Driver: accept or decline a rider's request. Declining frees the seat and is not a strike.
  const answer = (decision) => async (req, res, next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      if (!trip) return res.status(404).json({ error: TRIP_MESSAGES.not_found });
      if (trip.posterId !== req.user.id) return res.status(403).json({ error: TRIP_MESSAGES.not_driver });
      const riderId = req.params.riderId;
      const current = await store.reservations.status(trip.id, riderId);
      if (!current) return res.status(404).json({ error: TRIP_MESSAGES.no_request, reason: 'no_request' });
      if (decision === 'accept') {
        if (current !== 'pending') return res.status(409).json({ error: TRIP_MESSAGES.not_pending, reason: 'not_pending' });
        await store.reservations.setStatus(trip.id, riderId, 'confirmed');
      } else {
        await store.reservations.release(trip.id, riderId);
        publish('seat_released', { tripId: trip.id, seatsLeft: trip.seats - (await store.reservations.countForTrip(trip.id)), by: 'The driver' });
      }
      publish('seat_decision', { tripId: trip.id, userIds: [riderId], decision, by: req.user.displayName || 'The driver' });
      res.json({ ok: true, decision });
    } catch (e) { next(e); }
  };
  r.post('/:id/riders/:riderId/accept', requireUser(store), answer('accept'));
  r.post('/:id/riders/:riderId/decline', requireUser(store), answer('decline'));

  // Driver: mark the trip finished once it has left.
  r.post('/:id/finish', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(req.params.id);
      const verdict = decideFinishTrip({ trip, userId: req.user.id });
      if (!verdict.ok) return res.status(verdict.reason === 'not_found' ? 404 : verdict.reason === 'not_driver' ? 403 : 409).json({ error: TRIP_MESSAGES[verdict.reason], reason: verdict.reason });
      const done = await store.trips.markFinished(trip.id);
      if (!done) return res.status(409).json({ error: TRIP_MESSAGES.already_finished, reason: 'already_finished' });
      publish('trip_finished', { tripId: trip.id, userIds: await store.reservations.listRiders(trip.id), by: req.user.displayName || 'The driver' });
      res.json({ ok: true, trip: withPricing(done) });
    } catch (e) { next(e); }
  });

  // Give up my seat.
  r.delete('/:id/request', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(
        req.params.id
      );

      if (!trip) {
        return res.status(404).json({
          error: 'Not found',
        });
      }

      const released =
        await store.reservations.release(
          trip.id,
          req.user.id
        );

      if (!released) {
        return res.status(404).json({
          error: "You don't have a seat on this trip",
        });
      }

      const seatsLeft =
        trip.seats -
        (await store.reservations.countForTrip(
          trip.id
        ));

      const standing = await recordLeave(
        store,
        req.user.id,
        trip.departsAt,
        { tripId: trip.id }
      );

      publish('seat_released', {
        tripId: trip.id,
        seatsLeft,
        by: req.user.displayName || 'A rider',
      });

      res.json({
        ok: true,
        seatsLeft,
        ...standing,
      });

    } catch (e) {
      next(e);
    }
  });

  // Cancel a trip I posted.
  r.delete('/:id', requireUser(store), async (req, res, next) => {
    try {
      const trip = await store.trips.findById(
        req.params.id
      );

      if (!trip) {
        return res.status(404).json({
          error: 'Not found',
        });
      }

      if (!canCancel(trip, req.user)) {
        return res.status(403).json({
          error: 'Only the poster can cancel this trip',
        });
      }

      const riderIds =
        await store.reservations.listRiders(trip.id);

      await store.trips.delete(trip.id);

      publish('trip_cancelled', {
        tripId: trip.id,
        userIds: riderIds,
        route: `${trip.origin.label} → ${trip.destination.label}`,
        departsAt: trip.departsAt,
      });

      res.json({
        ok: true,
      });

    } catch (e) {
      next(e);
    }
  });

  return r;
}
