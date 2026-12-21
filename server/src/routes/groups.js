
import { Router } from 'express';
import { requireUser } from '../lib/auth.js';
import { validateGroup, GROUP_MESSAGES, findGroupMatch, decideFinishGroup } from '../lib/groups.js';
import { isSuspended, suspendedMessage } from '../lib/trust.js';
import { hiddenIdsFor, recordLeave } from './trust.js';
import { venmoLink } from '../lib/groupPayments.js';
import { publish } from '../lib/events.js';
import { validateMessage } from '../lib/messages.js';

// Tell the rest of the group something changed: the open group page refreshes and everyone else gets a toast.
function announce(type, group, actor, extra = {}) {
  publish(type, {
    groupId: group.id,
    userIds: (group.members ?? []).map((m) => m.userId).filter((id) => id !== actor.id),
    by: actor.displayName || 'Someone',
    ...extra,
  });
}

async function viewGroup(store, group, userId) {
  const { payment, ...rest } = group;

  if (
    !payment ||
    !group.members.some(m => m.userId === userId)
  ) {
    return rest;
  }

  const booker = await store.users.findById(
    payment.bookerId
  );

  const own = payment.shares.find(
    m => m.userId === userId
  );

  return {
    ...rest,
    payment,

    fareLink:
      own && own.userId !== payment.bookerId
        ? venmoLink(
            booker?.paymentHandle,
            own.shareCents
          )
        : null,

    feeLink: venmoLink(
      process.env.RUTHERE_VENMO_HANDLE,
      payment.serviceFeeCents
    ),
  };
}

const STATUS_BY_REASON = {
  not_found: 404,
  not_leader: 403,
  not_member: 403,
  locked: 409,
  cancelled: 409,
  departed: 409,
  already_joined: 409,
  full: 409,
  not_open: 409,
  not_departed: 409,
  already_finished: 409,
  invalid_spot: 400,
  fare_finalized: 409,
  not_locked: 409,
  fare_missing: 409,
  invalid_payment_state: 409,
  invalid_fare: 400,
};

function sendVerdictError(res, reason) {
  const status = STATUS_BY_REASON[reason] ?? 400;

  const error = ({
    fare_finalized:
      'Fare finalized; contact the booker about changes.',

    not_locked:
      'Lock the group before entering the fare.',

    fare_missing:
      'Enter the fare first.',

    invalid_payment_state:
      'Payment action is not allowed.',

    invalid_fare:
      'Enter a valid fare for 2–4 members.',
  })[reason] ??
    GROUP_MESSAGES[reason] ??
    'Unable to complete group action';

  return res.status(status).json({
    error,
    reason,
  });
}

export function groupsRouter(store) {
  const r = Router();

  // List active groups.
  r.get('/', requireUser(store), async (req, res, next) => {
    try {
      const hidden = await hiddenIdsFor(store, req.user.id);
      const groups = (await store.groups.listActive())
        .filter((g) => !g.members.some((m) => hidden.has(m.userId) && m.userId !== req.user.id));

      res.json(
        groups.map(({ payment, ...group }) => group)
      );
    } catch (e) {
      next(e);
    }
  });

  // Group details.
  r.get('/:id', requireUser(store), async (req, res, next) => {
    try {
      const group = await store.groups.findById(
        req.params.id
      );

      if (!group) {
        return res.status(404).json({
          error: 'Not found',
        });
      }

      res.json(
        await viewGroup(store, group, req.user.id)
      );
    } catch (e) {
      next(e);
    }
  });

  // Create group.
  r.post('/', requireUser(store), async (req, res, next) => {
    try {
      const errors = validateGroup(req.body);

      if (errors.length) {
        return res.status(400).json({ errors });
      }

      const {
        meetingSpot,
        destination,
        departsAt,
        maxCapacity = 4,
      } = req.body;

      const group = await store.groups.create({
        creatorId: req.user.id,
        meetingSpot,
        destination,
        departsAt: new Date(departsAt).toISOString(),
        maxCapacity,
      });

      res.status(201).json(group);
    } catch (e) {
      next(e);
    }
  });

  // Suspended riders and blocked pairs can't join a group, same as driver trips.
  async function joinRefusal(groupId, user) {
    if (isSuspended(user)) return { status: 403, body: { error: suspendedMessage(user.suspendedUntil), reason: 'suspended' } };
    const group = await store.groups.findById(groupId);
    if (group) {
      const hidden = await hiddenIdsFor(store, user.id);
      if (group.members.some((m) => hidden.has(m.userId))) return { status: 409, body: { error: "You can't join this group", reason: 'blocked' } };
    }
    return null;
  }

  // Find a group for me, or start one. Same meeting spot and destination, leaving within 15 minutes.
  r.post('/match', requireUser(store), async (req, res, next) => {
    try {
      const errors = validateGroup(req.body);
      if (errors.length) return res.status(400).json({ errors });
      if (isSuspended(req.user)) return res.status(403).json({ error: suspendedMessage(req.user.suspendedUntil), reason: 'suspended' });
      const { meetingSpot, destination, departsAt, maxCapacity = 4 } = req.body;
      const hidden = await hiddenIdsFor(store, req.user.id);
      const found = findGroupMatch(await store.groups.listActive(), { meetingSpot, destination, departsAt }, req.user.id, hidden);
      if (found) {
        const verdict = await store.groups.join(found.id, req.user.id);
        if (verdict.ok) {
          announce('group_joined', verdict.group, req.user);
          if (verdict.group.status === 'locked') announce('group_locked', verdict.group, req.user);
          return res.status(201).json({ matched: true, group: await viewGroup(store, verdict.group, req.user.id) });
        }
        // Lost a race for the last spot: fall through and start a group instead.
      }
      const group = await store.groups.create({ creatorId: req.user.id, meetingSpot, destination, departsAt: new Date(departsAt).toISOString(), maxCapacity });
      res.status(201).json({ matched: false, group });
    } catch (e) { next(e); }
  });

  // The leader marks the ride finished once it has left.
  r.post('/:id/finish', requireUser(store), async (req, res, next) => {
    try {
      const group = await store.groups.findById(req.params.id);
      const verdict = decideFinishGroup({ group, userId: req.user.id, members: group?.members ?? [] });
      if (!verdict.ok) return sendVerdictError(res, verdict.reason);
      const done = await store.groups.markFinished(group.id);
      if (!done) return sendVerdictError(res, 'already_finished');
      announce('group_finished', done, req.user);
      res.json({ ok: true, group: await viewGroup(store, done, req.user.id) });
    } catch (e) { next(e); }
  });

  // Join group.
  r.post('/:id/join', requireUser(store), async (req, res, next) => {
    try {
      const refused = await joinRefusal(req.params.id, req.user);
      if (refused) return res.status(refused.status).json(refused.body);

      const verdict = await store.groups.join(
        req.params.id,
        req.user.id
      );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }
      announce('group_joined', verdict.group, req.user);
      if (verdict.group.status === 'locked') announce('group_locked', verdict.group, req.user);

      res.status(201).json({
        ok: true,
        group: await viewGroup(
          store,
          verdict.group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Leave group.
  r.delete('/:id/leave', requireUser(store), async (req, res, next) => {
    try {
      const verdict = await store.groups.leave(
        req.params.id,
        req.user.id
      );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }
      announce(verdict.group.status === 'cancelled' ? 'group_cancelled' : 'group_left', verdict.group, req.user);

      // Leaving within an hour of departure is a strike, same as giving up a seat on a driver's trip.
      const standing = await recordLeave(store, req.user.id, verdict.group.departureTime);

      res.json({
        ok: true,
        ...standing,
        group: await viewGroup(
          store,
          verdict.group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Lock group.
  r.patch('/:id/lock', requireUser(store), async (req, res, next) => {
    try {
      const verdict = await store.groups.lock(
        req.params.id,
        req.user.id
      );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }
      announce('group_locked', verdict.group, req.user);

      res.json({
        ok: true,
        group: await viewGroup(
          store,
          verdict.group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Update meeting spot.
  r.patch('/:id/meeting-spot', requireUser(store), async (req, res, next) => {
    try {
      const { meetingSpot } = req.body ?? {};

      const verdict =
        await store.groups.updateMeetingSpot(
          req.params.id,
          req.user.id,
          meetingSpot
        );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }

      res.json({
        ok: true,
        group: await viewGroup(
          store,
          verdict.group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Zen: Enter and finalize the actual Uber fare.
  r.post('/:id/fare', requireUser(store), async (req, res, next) => {
    try {
      const verdict =
        await store.groups.changePayment(
          req.params.id,
          req.user.id,
          'fare',
          req.body ?? {}
        );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }

      const group = await store.groups.findById(
        req.params.id
      );

      announce('fare_entered', group, req.user);

      res.json({
        group: await viewGroup(
          store,
          group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Zen: Report or confirm group payments.
  r.post('/:id/payment', requireUser(store), async (req, res, next) => {
    try {
      const action = req.body?.action;

      if (
        action === 'fee' &&
        !venmoLink(
          process.env.RUTHERE_VENMO_HANDLE,
          100
        )
      ) {
        return res.status(400).json({
          error: 'Service fee collection is not configured',
        });
      }

      if (!['paid', 'received', 'fee'].includes(action)) {
        return res.status(400).json({
          error: 'Invalid payment action',
        });
      }

      const verdict =
        await store.groups.changePayment(
          req.params.id,
          req.user.id,
          action,
          req.body
        );

      if (!verdict.ok) {
        return sendVerdictError(res, verdict.reason);
      }

      const group = await store.groups.findById(
        req.params.id
      );

      res.json({
        group: await viewGroup(
          store,
          group,
          req.user.id
        ),
      });
    } catch (e) {
      next(e);
    }
  });

  // Group chat: only members can read or write.
  r.get('/:id/messages', requireUser(store), async (req, res, next) => {
    try {
      if (!(await store.groups.findById(req.params.id))) return res.status(404).json({ error: 'Not found' });
      if (!(await store.groups.isMember(req.params.id, req.user.id))) return res.status(403).json({ error: GROUP_MESSAGES.not_member });
      res.json(await store.groupMessages.list(req.params.id));
    } catch (e) { next(e); }
  });

  r.post('/:id/messages', requireUser(store), async (req, res, next) => {
    try {
      const group = await store.groups.findById(req.params.id);
      if (!group) return res.status(404).json({ error: 'Not found' });
      if (!(await store.groups.isMember(req.params.id, req.user.id))) return res.status(403).json({ error: GROUP_MESSAGES.not_member });
      const checked = validateMessage(req.body?.text);
      if (!checked.ok) return res.status(400).json({ error: checked.error });
      const message = await store.groupMessages.add(req.params.id, req.user.id, checked.text);
      publish('group_message', { groupId: req.params.id, message });
      res.status(201).json(message);
    } catch (e) { next(e); }
  });

  return r;
}
