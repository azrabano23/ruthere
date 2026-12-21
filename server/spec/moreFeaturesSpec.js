// Features built after the first final-report draft: finishing rides, strikes and blocks for groups,
// driver approval of riders, automatic group matching, and admin-edited pickup spots.
import http from 'node:http';
import { createApp } from '../src/app.js';
import { createStore } from '../src/db/store.js';
import { bus } from '../src/lib/events.js';
import { hashCode, CODE_TTL_MS } from '../src/lib/auth.js';
import { findGroupMatch, decideFinishGroup } from '../src/lib/groups.js';
import { decideFinishTrip } from '../src/lib/trips.js';
import { validateSpot } from '../src/lib/pickupSpots.js';

const ADMIN = 'boss@scarletmail.rutgers.edu';
async function startServer() {
  delete process.env.DATABASE_URL; delete process.env.BREVO_API_KEY;
  process.env.ADMIN_EMAILS = ADMIN;
  const store = await createStore();
  const server = http.createServer(createApp(store));
  server.listen(0);
  await new Promise((r) => server.once('listening', r));
  return { store, server, base: `http://127.0.0.1:${server.address().port}` };
}
function client(base) {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
}
async function signIn(store, call, email, name) {
  await call('POST', '/auth/request-code', { email });
  await store.codes.upsert(email, { codeHash: hashCode('123456'), expiresAt: Date.now() + CODE_TTL_MS, attempts: 0 });
  const user = (await call('POST', '/auth/verify', { email, code: '123456' })).body.user;
  await call('PATCH', '/auth/me', { displayName: name });
  return { ...user, displayName: name };
}
const inMinutes = (m) => new Date(Date.now() + m * 60_000).toISOString();
const spot = { meetingSpot: 'Busch Student Center', destination: 'Newark Penn Station' };
async function approveDriver(store, user) {
  const a = await store.driverApplications.create(user.id, { carMakeModel: 'Honda Civic', carColor: 'blue', licensePlate: 'ABC123', seatsAvailable: 4, licenseConfirmed: true, insuranceConfirmed: true });
  await store.driverApplications.review(a.id, { status: 'approved', reviewerId: user.id });
}
const tripBody = (extra = {}) => ({ origin: { label: 'Busch', lat: 40.52, lng: -74.45 }, destination: { label: 'Newark Penn', lat: 40.73, lng: -74.16 }, departsAt: inMinutes(120), seats: 2, pricePerSeatCents: 500, ...extra });

describe('rules', () => {
  it('only the driver finishes a trip, after it has left, once', () => {
    const trip = { posterId: 'd', departsAt: inMinutes(-5) };
    expect(decideFinishTrip({ trip, userId: 'd' }).ok).toBeTrue();
    expect(decideFinishTrip({ trip, userId: 'x' }).reason).toBe('not_driver');
    expect(decideFinishTrip({ trip: { ...trip, departsAt: inMinutes(5) }, userId: 'd' }).reason).toBe('not_departed');
    expect(decideFinishTrip({ trip: { ...trip, finishedAt: 'now' }, userId: 'd' }).reason).toBe('already_finished');
    expect(decideFinishTrip({ trip: null, userId: 'd' }).reason).toBe('not_found');
  });
  it('only the leader finishes a group, after it has left', () => {
    const group = { departureTime: inMinutes(-5) }; const members = [{ userId: 'l', role: 'leader' }, { userId: 'm', role: 'member' }];
    expect(decideFinishGroup({ group, userId: 'l', members }).ok).toBeTrue();
    expect(decideFinishGroup({ group, userId: 'm', members }).reason).toBe('not_leader');
    expect(decideFinishGroup({ group: { departureTime: inMinutes(5) }, userId: 'l', members }).reason).toBe('not_departed');
  });
  it('matches the closest open group with room, and skips blocked, full, own and far-off groups', () => {
    const g = (id, mins, n, extra = {}) => ({ id, status: 'open', ...spot, departureTime: inMinutes(mins), maxCapacity: 4, members: Array.from({ length: n }, (_, i) => ({ userId: `${id}${i}` })), ...extra });
    const want = { ...spot, departsAt: inMinutes(60) };
    expect(findGroupMatch([g('far', 120, 2), g('near', 65, 1), g('exact', 60, 1)], want, 'me').id).toBe('exact');
    expect(findGroupMatch([g('a', 62, 1), g('b', 62, 3)], want, 'me').id).toBe('b'); // ties go to the fuller group
    expect(findGroupMatch([g('full', 60, 4)], want, 'me')).toBeNull();
    expect(findGroupMatch([g('mine', 60, 1, { members: [{ userId: 'me' }] })], want, 'me')).toBeNull();
    expect(findGroupMatch([g('blk', 60, 1)], want, 'me', new Set(['blk0']))).toBeNull();
    expect(findGroupMatch([g('locked', 60, 2, { status: 'locked' })], want, 'me')).toBeNull();
    expect(findGroupMatch([g('elsewhere', 60, 1, { meetingSpot: 'Hill Center' })], want, 'me')).toBeNull();
    expect(findGroupMatch([g('caps', 60, 1, { meetingSpot: '  busch student center ' })], want, 'me').id).toBe('caps');
  });
  it('validates a new pickup spot', () => {
    expect(validateSpot({ label: 'Rec Center', campus: 'Livingston', lat: '40.52', lng: -74.43 }).spot).toEqual({ label: 'Rec Center', campus: 'Livingston', lat: 40.52, lng: -74.43 });
    expect(validateSpot({ label: 'x', campus: '', lat: 'north', lng: 999 }).errors.length).toBe(4);
  });
});

describe('groups: strikes, blocks, matching, finishing', () => {
  let ctx, a, b, c, lead, other, third;
  beforeEach(async () => {
    ctx = await startServer();
    a = client(ctx.base); b = client(ctx.base); c = client(ctx.base);
    lead = await signIn(ctx.store, a, 'lead@scarletmail.rutgers.edu', 'Lee Leader');
    other = await signIn(ctx.store, b, 'other@scarletmail.rutgers.edu', 'Olivia Other');
    third = await signIn(ctx.store, c, 'third@scarletmail.rutgers.edu', 'Theo Third');
  });
  afterEach(() => { bus.removeAllListeners('event'); ctx.server.close(); });

  it('gives a strike for leaving a group less than an hour before it goes, and none for leaving early', async () => {
    const soon = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(30) })).body.id;
    const later = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(300) })).body.id;
    await b('POST', `/groups/${soon}/join`); await b('POST', `/groups/${later}/join`);
    const early = (await b('DELETE', `/groups/${later}/leave`)).body;
    expect(early.strike).toBeFalse();
    const late = (await b('DELETE', `/groups/${soon}/leave`)).body;
    expect(late.strike).toBeTrue();
    expect(late.strikes).toBe(1);
    expect((await b('GET', '/trust/me')).body.strikes).toBe(1);
  });

  it('suspends someone at the third strike and then refuses them every group', async () => {
    for (let i = 0; i < 3; i++) {
      const id = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(30) })).body.id;
      await b('POST', `/groups/${id}/join`); await b('DELETE', `/groups/${id}/leave`);
    }
    expect((await b('GET', '/trust/me')).body.suspendedUntil).toBeTruthy();
    const fresh = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(200) })).body.id;
    const res = await b('POST', `/groups/${fresh}/join`);
    expect(res.status).toBe(403);
    expect(res.body.reason).toBe('suspended');
    expect((await b('POST', '/groups/match', { ...spot, departsAt: inMinutes(200) })).status).toBe(403);
  });

  it('keeps blocked people out of each other\'s groups', async () => {
    const id = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(200) })).body.id;
    await b('POST', '/trust/blocks', { userId: lead.id });
    const res = await b('POST', `/groups/${id}/join`);
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe('blocked');
    expect((await b('GET', '/groups')).body.some((g) => g.id === id)).toBeFalse();
    expect((await c('GET', '/groups')).body.some((g) => g.id === id)).toBeTrue();
  });

  it('places a rider in a matching group, or starts one when there is none', async () => {
    const t = inMinutes(200);
    const first = (await a('POST', '/groups/match', { ...spot, departsAt: t })).body;
    expect(first.matched).toBeFalse();            // nothing to join yet, so a new group is started
    const second = (await b('POST', '/groups/match', { ...spot, departsAt: inMinutes(205) })).body;
    expect(second.matched).toBeTrue();
    expect(second.group.id).toBe(first.group.id);
    expect(second.group.members.length).toBe(2);
    const farOff = (await c('POST', '/groups/match', { ...spot, departsAt: inMinutes(400) })).body;
    expect(farOff.matched).toBeFalse();
    expect(farOff.group.id).not.toBe(first.group.id);
  });

  it('refuses a bad match request', async () => {
    expect((await a('POST', '/groups/match', { ...spot, departsAt: inMinutes(1) })).status).toBe(400);
  });

  it('lets the leader mark a group finished once, after it left', async () => {
    const id = (await a('POST', '/groups', { ...spot, departsAt: inMinutes(200) })).body.id;
    await b('POST', `/groups/${id}/join`);
    expect((await a('POST', `/groups/${id}/finish`)).status).toBe(409);       // hasn't left
    spyOn(Date, 'now').and.returnValue(Date.now() + 300 * 60_000);
    expect((await b('POST', `/groups/${id}/finish`)).status).toBe(403);       // not the leader
    const ok = await a('POST', `/groups/${id}/finish`);
    expect(ok.status).toBe(200);
    expect(ok.body.group.finishedAt).toBeTruthy();
    expect((await a('POST', `/groups/${id}/finish`)).status).toBe(409);       // only once
  });
});

describe('trips: finishing and driver approval', () => {
  let ctx, d, r1, r2, x, driver, rider1, rider2, outsider;
  beforeEach(async () => {
    ctx = await startServer();
    d = client(ctx.base); r1 = client(ctx.base); r2 = client(ctx.base); x = client(ctx.base);
    driver = await signIn(ctx.store, d, 'driver@scarletmail.rutgers.edu', 'Dana Driver');
    rider1 = await signIn(ctx.store, r1, 'rider1@scarletmail.rutgers.edu', 'Rae One');
    rider2 = await signIn(ctx.store, r2, 'rider2@scarletmail.rutgers.edu', 'Ray Two');
    outsider = await signIn(ctx.store, x, 'x@scarletmail.rutgers.edu', 'Xavier X');
    await approveDriver(ctx.store, driver);
  });
  afterEach(() => { bus.removeAllListeners('event'); ctx.server.close(); });

  describe('with approval switched on', () => {
    let tripId, seen;
    beforeEach(async () => {
      tripId = (await d('POST', '/trips', tripBody({ requireApproval: true }))).body.id;
      seen = []; bus.on('event', (e) => seen.push(e));
    });

    it('holds a seat as pending and tells the driver', async () => {
      const res = await r1('POST', `/trips/${tripId}/request`);
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('pending');
      expect(res.body.seatsLeft).toBe(1);               // the seat is held while the driver decides
      expect(seen.find((e) => e.type === 'seat_request').userIds).toEqual([driver.id]);
      expect((await r1('GET', `/trips/${tripId}`)).body.myStatus).toBe('pending');
      const mine = (await d('GET', `/trips/${tripId}`)).body.seatPayments.find((s) => s.riderId === rider1.id);
      expect(mine.seatStatus).toBe('pending');
    });

    it('stops a pending rider paying before they are accepted', async () => {
      await r1('POST', `/trips/${tripId}/request`);
      const res = await r1('POST', `/trips/${tripId}/payment`);
      expect(res.status).toBe(409);
      expect(res.body.reason).toBe('pending');
    });

    it('lets the driver accept, and then the rider can pay', async () => {
      await r1('POST', `/trips/${tripId}/request`);
      const ok = await d('POST', `/trips/${tripId}/riders/${rider1.id}/accept`);
      expect(ok.status).toBe(200);
      expect(seen.find((e) => e.type === 'seat_decision').userIds).toEqual([rider1.id]);
      expect((await r1('GET', `/trips/${tripId}`)).body.myStatus).toBe('confirmed');
      expect((await r1('POST', `/trips/${tripId}/payment`)).status).toBe(200);
      expect((await d('POST', `/trips/${tripId}/riders/${rider1.id}/accept`)).status).toBe(409); // already answered
    });

    it('lets the driver decline: seat freed, no strike for the rider', async () => {
      await r1('POST', `/trips/${tripId}/request`);
      expect((await d('POST', `/trips/${tripId}/riders/${rider1.id}/decline`)).status).toBe(200);
      expect((await x('GET', `/trips/${tripId}`)).body.seatsLeft).toBe(2);
      expect((await r1('GET', `/trips/${tripId}`)).body.joined).toBeFalse();
      expect((await r1('GET', '/trust/me')).body.strikes).toBe(0);
      expect((await r2('POST', `/trips/${tripId}/request`)).status).toBe(201);
    });

    it('only the driver can answer, and only for riders who asked', async () => {
      await r1('POST', `/trips/${tripId}/request`);
      expect((await r2('POST', `/trips/${tripId}/riders/${rider1.id}/accept`)).status).toBe(403);
      expect((await d('POST', `/trips/${tripId}/riders/${rider2.id}/accept`)).status).toBe(404);
      expect((await d('POST', `/trips/00000000-0000-4000-8000-000000000000/riders/${rider1.id}/accept`)).status).toBe(404);
    });

    it('still never sells the last seat twice', async () => {
      const t1 = (await d('POST', '/trips', tripBody({ requireApproval: true, seats: 1 }))).body.id;
      const results = await Promise.all([r1('POST', `/trips/${t1}/request`), r2('POST', `/trips/${t1}/request`), x('POST', `/trips/${t1}/request`)]);
      expect(results.filter((r) => r.status === 201).length).toBe(1);
    });
  });

  it('reserves instantly when approval is off (the old behavior)', async () => {
    const tripId = (await d('POST', '/trips', tripBody())).body.id;
    const res = await r1('POST', `/trips/${tripId}/request`);
    expect(res.body.status).toBe('confirmed');
    expect((await r1('POST', `/trips/${tripId}/payment`)).status).toBe(200);
  });

  it('includes the driver\'s average rating on the trip page', async () => {
    const tripId = (await d('POST', '/trips', tripBody())).body.id;
    expect((await r1('GET', `/trips/${tripId}`)).body.posterRating).toEqual({ count: 0, average: null });
  });

  describe('finishing', () => {
    it('lets the driver finish once after departure, and tells the riders', async () => {
      const trip = await ctx.store.trips.create({ posterId: driver.id, origin: { label: 'A', lat: 1, lng: 1 }, destination: { label: 'B', lat: 2, lng: 2 }, departsAt: inMinutes(60), seats: 2, pricePerSeatCents: 500 });
      await ctx.store.reservations.reserve(trip.id, rider1.id);
      expect((await d('POST', `/trips/${trip.id}/finish`)).status).toBe(409);   // not left yet
      spyOn(Date, 'now').and.returnValue(Date.now() + 2 * 3600_000);
      const seen = []; bus.on('event', (e) => seen.push(e));
      expect((await r1('POST', `/trips/${trip.id}/finish`)).status).toBe(403);
      const ok = await d('POST', `/trips/${trip.id}/finish`);
      expect(ok.status).toBe(200);
      expect(ok.body.trip.finishedAt).toBeTruthy();
      expect(seen.find((e) => e.type === 'trip_finished').userIds).toEqual([rider1.id]);
      expect((await d('POST', `/trips/${trip.id}/finish`)).status).toBe(409);
      expect((await d('POST', '/trips/00000000-0000-4000-8000-000000000000/finish')).status).toBe(404);
      expect((await d('GET', `/trips/${trip.id}`)).body.finishedAt).toBeTruthy();
    });
  });
});

describe('admin pickup spots', () => {
  let ctx, admin, user, ca, cu;
  beforeEach(async () => {
    ctx = await startServer();
    ca = client(ctx.base); cu = client(ctx.base);
    admin = await signIn(ctx.store, ca, ADMIN, 'Alex Admin');
    user = await signIn(ctx.store, cu, 'plain@scarletmail.rutgers.edu', 'Pat Plain');
  });
  afterEach(() => ctx.server.close());

  it('lists the built-in spots to anyone', async () => {
    const spots = (await cu('GET', '/pickup-spots')).body;
    expect(spots.length).toBe(11);
    expect(spots.find((s) => s.label === 'The Yard').campus).toBe('College Ave');
  });

  it('lets an admin add and remove a spot, and refuses everyone else', async () => {
    const body = { label: 'Rec Center', campus: 'Livingston', lat: 40.52, lng: -74.43 };
    expect((await cu('POST', '/pickup-spots', body)).status).toBe(403);
    const made = await ca('POST', '/pickup-spots', body);
    expect(made.status).toBe(201);
    expect((await cu('GET', '/pickup-spots')).body.some((s) => s.id === made.body.id)).toBeTrue();
    expect((await cu('DELETE', `/pickup-spots/${made.body.id}`)).status).toBe(403);
    expect((await ca('DELETE', `/pickup-spots/${made.body.id}`)).status).toBe(200);
    expect((await ca('DELETE', `/pickup-spots/${made.body.id}`)).status).toBe(404);
    expect((await cu('GET', '/pickup-spots')).body.some((s) => s.id === made.body.id)).toBeFalse();
  });

  it('rejects an invalid spot', async () => {
    const res = await ca('POST', '/pickup-spots', { label: '', campus: 'x', lat: 'a', lng: 0 });
    expect(res.status).toBe(400);
    expect(res.body.errors.length).toBeGreaterThan(1);
  });
});
