// The three stories that were unbuilt at the midterm: live group events, group chat and ratings.
import http from 'node:http';
import { io as connectClient } from 'socket.io-client';
import { createApp } from '../src/app.js';
import { createStore } from '../src/db/store.js';
import { createRealtime } from '../src/lib/realtime.js';
import { bus } from '../src/lib/events.js';
import { signSocketToken, hashCode, CODE_TTL_MS } from '../src/lib/auth.js';
import { validateMessage, MAX_MESSAGE_LENGTH } from '../src/lib/messages.js';
import { validateRating, decideRating } from '../src/lib/ratings.js';

async function startServer() {
  delete process.env.DATABASE_URL;
  delete process.env.BREVO_API_KEY;
  const store = await createStore();
  const server = http.createServer(createApp(store));
  const io = createRealtime(server, store);
  server.listen(0);
  await new Promise((r) => server.once('listening', r));
  return { store, server, io, base: `http://127.0.0.1:${server.address().port}` };
}
function client(base) {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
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
const hour = () => new Date(Date.now() + 3600_000).toISOString();
const group = { meetingSpot: 'Busch Student Center', destination: 'Newark Penn Station' };

describe('group live events', () => {
  let ctx, leader, other, third, a, b, c, gid, seen;
  beforeEach(async () => {
    ctx = await startServer();
    a = client(ctx.base); b = client(ctx.base); c = client(ctx.base);
    leader = await signIn(ctx.store, a, 'lead@scarletmail.rutgers.edu', 'Lee Leader');
    other = await signIn(ctx.store, b, 'other@scarletmail.rutgers.edu', 'Olivia Other');
    third = await signIn(ctx.store, c, 'third@scarletmail.rutgers.edu', 'Theo Third');
    gid = (await a('POST', '/groups', { ...group, departsAt: hour(), maxCapacity: 4 })).body.id;
    seen = [];
    bus.on('event', (e) => seen.push(e));
  });
  afterEach(() => { bus.removeAllListeners('event'); ctx.io.close(); ctx.server.close(); });

  it('tells the group when someone joins, and names who', async () => {
    await b('POST', `/groups/${gid}/join`);
    const e = seen.find((x) => x.type === 'group_joined');
    expect(e.groupId).toBe(gid);
    expect(e.by).toBe('Olivia Other');
    expect(e.userIds).toEqual([leader.id]); // the joiner is not told about themselves
  });

  it('tells the group when someone leaves', async () => {
    await b('POST', `/groups/${gid}/join`);
    await c('POST', `/groups/${gid}/join`);
    seen.length = 0;
    await b('DELETE', `/groups/${gid}/leave`);
    const e = seen.find((x) => x.type === 'group_left');
    expect(e.userIds.sort()).toEqual([leader.id, third.id].sort());
  });

  it('announces a lock and a fare', async () => {
    await b('POST', `/groups/${gid}/join`);
    seen.length = 0;
    await a('PATCH', `/groups/${gid}/lock`);
    expect(seen.some((x) => x.type === 'group_locked' && x.userIds.includes(other.id))).toBeTrue();
    await a('POST', `/groups/${gid}/fare`, { fareCents: 2400 });
    expect(seen.some((x) => x.type === 'fare_entered' && x.userIds.includes(other.id))).toBeTrue();
  });

  it('announces the lock when the last seat fills', async () => {
    const small = (await a('POST', '/groups', { ...group, departsAt: hour(), maxCapacity: 2 })).body.id;
    seen.length = 0;
    await b('POST', `/groups/${small}/join`);
    expect(seen.map((x) => x.type)).toEqual(['group_joined', 'group_locked']);
  });

  it('announces a cancelled group when the last member leaves', async () => {
    seen.length = 0;
    await a('DELETE', `/groups/${gid}/leave`);
    expect(seen.some((x) => x.type === 'group_cancelled' && x.groupId === gid)).toBeTrue();
  });

  it('does not announce a join that was refused', async () => {
    await a('POST', `/groups/${gid}/join`); // leader is already in
    expect(seen.length).toBe(0);
  });

  it('delivers over a real socket, only to members', async () => {
    const mem = connectClient(ctx.base, { auth: { token: signSocketToken(other) }, transports: ['websocket'], reconnection: false });
    const out = connectClient(ctx.base, { auth: { token: signSocketToken(third) }, transports: ['websocket'], reconnection: false });
    await Promise.all([mem, out].map((s) => new Promise((r) => s.once('connect', r))));
    await b('POST', `/groups/${gid}/join`);
    const ack1 = await new Promise((r) => mem.emit('watch', { groupId: gid }, r));
    const ack2 = await new Promise((r) => out.emit('watch', { groupId: gid }, r));
    expect(ack1.ok).toBeTrue();
    expect(ack2.ok).toBeFalse(); // not a member: refused
    const heard = new Promise((resolve, reject) => { setTimeout(() => reject(new Error('no group event')), 2000); mem.once('group', resolve); });
    await a('PATCH', `/groups/${gid}/lock`);
    expect((await heard).type).toBe('group_locked');
    mem.close(); out.close();
  });
});

describe('group chat', () => {
  let ctx, a, b, c, gid;
  beforeEach(async () => {
    ctx = await startServer();
    a = client(ctx.base); b = client(ctx.base); c = client(ctx.base);
    await signIn(ctx.store, a, 'lead@scarletmail.rutgers.edu', 'Lee Leader');
    await signIn(ctx.store, b, 'other@scarletmail.rutgers.edu', 'Olivia Other');
    await signIn(ctx.store, c, 'outsider@scarletmail.rutgers.edu', 'Out Sider');
    gid = (await a('POST', '/groups', { ...group, departsAt: hour() })).body.id;
    await b('POST', `/groups/${gid}/join`);
  });
  afterEach(() => { bus.removeAllListeners('event'); ctx.io.close(); ctx.server.close(); });

  it('lets members talk and shows messages oldest first with the sender name', async () => {
    expect((await a('POST', `/groups/${gid}/messages`, { text: '  Meet at the front doors  ' })).status).toBe(201);
    await b('POST', `/groups/${gid}/messages`, { text: 'On my way' });
    const list = (await b('GET', `/groups/${gid}/messages`)).body;
    expect(list.map((m) => m.text)).toEqual(['Meet at the front doors', 'On my way']);
    expect(list[0].displayName).toBe('Lee Leader');
  });

  it('keeps people outside the group out of the chat', async () => {
    expect((await c('GET', `/groups/${gid}/messages`)).status).toBe(403);
    expect((await c('POST', `/groups/${gid}/messages`, { text: 'hi' })).status).toBe(403);
  });

  it('rejects empty and over-long messages, and unknown groups', async () => {
    expect((await a('POST', `/groups/${gid}/messages`, { text: '   ' })).status).toBe(400);
    expect((await a('POST', `/groups/${gid}/messages`, { text: 'x'.repeat(MAX_MESSAGE_LENGTH + 1) })).status).toBe(400);
    expect((await a('GET', '/groups/00000000-0000-4000-8000-000000000000/messages')).status).toBe(404);
  });

  it('publishes each message to the group room', async () => {
    const seen = [];
    bus.on('event', (e) => seen.push(e));
    await a('POST', `/groups/${gid}/messages`, { text: 'hello' });
    const e = seen.find((x) => x.type === 'group_message');
    expect(e.groupId).toBe(gid);
    expect(e.message.text).toBe('hello');
  });

  it('checks the rules without a database', () => {
    expect(validateMessage(' hi ')).toEqual({ ok: true, text: 'hi' });
    expect(validateMessage(undefined).ok).toBeFalse();
    expect(validateMessage(42).ok).toBeFalse();
  });
});

describe('ratings', () => {
  it('only allows 1 to 5 whole stars and short comments', () => {
    expect(validateRating({ stars: 5, comment: 'great' }).errors).toEqual([]);
    for (const stars of [0, 6, 3.5, '4', undefined]) expect(validateRating({ stars }).errors.length).toBe(1);
    expect(validateRating({ stars: 4, comment: 'x'.repeat(301) }).errors.length).toBe(1);
  });

  it('decides who may rate whom', () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const base = { participantIds: ['a', 'b'], departsAt: past };
    expect(decideRating({ raterId: 'a', ratedId: 'b', ...base }).ok).toBeTrue();
    expect(decideRating({ raterId: 'a', ratedId: 'a', ...base }).reason).toBe('self');
    expect(decideRating({ raterId: 'a', ratedId: 'z', ...base }).reason).toBe('not_participant');
    expect(decideRating({ raterId: 'z', ratedId: 'a', ...base }).reason).toBe('not_participant');
    expect(decideRating({ raterId: 'a', ratedId: 'b', participantIds: ['a', 'b'], departsAt: new Date(Date.now() + 60_000).toISOString() }).reason).toBe('not_departed');
  });

  describe('through the API', () => {
    let ctx, d, r1, r2, x, driver, rider1, rider2, trip;
    beforeEach(async () => {
      ctx = await startServer();
      d = client(ctx.base); r1 = client(ctx.base); r2 = client(ctx.base); x = client(ctx.base);
      driver = await signIn(ctx.store, d, 'driver@scarletmail.rutgers.edu', 'Dana Driver');
      rider1 = await signIn(ctx.store, r1, 'r1@scarletmail.rutgers.edu', 'Rae Rider');
      rider2 = await signIn(ctx.store, r2, 'r2@scarletmail.rutgers.edu', 'Ray Rider');
      await signIn(ctx.store, x, 'x@scarletmail.rutgers.edu', 'Xan Stranger');
      // A trip leaving in an hour. Seats can only be taken before departure, so each test jumps the clock forward when it needs the ride to have left.
      trip = await ctx.store.trips.create({ posterId: driver.id, origin: { label: 'A', lat: 1, lng: 1 }, destination: { label: 'B', lat: 2, lng: 2 }, departsAt: hour(), seats: 3, pricePerSeatCents: 500 });
      await ctx.store.reservations.reserve(trip.id, rider1.id);
      await ctx.store.reservations.reserve(trip.id, rider2.id);
    });
    afterEach(() => { ctx.io.close(); ctx.server.close(); });
    const realNow = Date.now.bind(Date);
    const twoHoursLater = () => spyOn(Date, 'now').and.callFake(() => realNow() + 2 * 3600_000);

    it('lists everyone else on the ride and lets you rate them after it leaves', async () => {
      twoHoursLater();
      const mine = (await r1('GET', `/ratings/trip/${trip.id}`)).body;
      expect(mine.canRate).toBeTrue();
      expect(mine.people.map((p) => p.displayName).sort()).toEqual(['Dana Driver', 'Ray Rider']);
      const res = await r1('POST', '/ratings', { userId: driver.id, contextType: 'trip', contextId: trip.id, stars: 5, comment: 'Smooth ride' });
      expect(res.status).toBe(201);
      const again = (await r1('GET', `/ratings/trip/${trip.id}`)).body.people.find((p) => p.userId === driver.id);
      expect(again.stars).toBe(5);
      expect(again.comment).toBe('Smooth ride');
    });

    it('averages ratings and lets a rider change their mind without double counting', async () => {
      twoHoursLater();
      await r1('POST', '/ratings', { userId: driver.id, contextType: 'trip', contextId: trip.id, stars: 5 });
      await r2('POST', '/ratings', { userId: driver.id, contextType: 'trip', contextId: trip.id, stars: 4 });
      await r2('POST', '/ratings', { userId: driver.id, contextType: 'trip', contextId: trip.id, stars: 2 });
      const s = (await x('GET', `/ratings/user/${driver.id}`)).body;
      expect(s).toEqual({ count: 2, average: 3.5 });
      expect((await x('GET', `/ratings/user/${rider1.id}`)).body).toEqual({ count: 0, average: null });
    });

    it('refuses strangers, self-ratings, bad stars and unknown rides', async () => {
      twoHoursLater();
      const body = (userId, stars = 5) => ({ userId, contextType: 'trip', contextId: trip.id, stars });
      expect((await x('POST', '/ratings', body(driver.id))).status).toBe(403);
      expect((await x('GET', `/ratings/trip/${trip.id}`)).status).toBe(403);
      expect((await r1('POST', '/ratings', body(rider1.id))).status).toBe(403);
      expect((await r1('POST', '/ratings', body(driver.id, 9))).status).toBe(400);
      expect((await r1('POST', '/ratings', { ...body(driver.id), contextType: 'bus' })).status).toBe(400);
      expect((await r1('POST', '/ratings', { ...body(driver.id), contextId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);
    });

    it('waits until the ride has left', async () => {
      expect((await r1('GET', `/ratings/trip/${trip.id}`)).body.canRate).toBeFalse();
      const res = await r1('POST', '/ratings', { userId: driver.id, contextType: 'trip', contextId: trip.id, stars: 5 });
      expect(res.status).toBe(409);
      expect(res.body.reason).toBe('not_departed');
    });

    it('works for groups too', async () => {
      const gid = (await d('POST', '/groups', { ...group, departsAt: hour() })).body.id;
      await r1('POST', `/groups/${gid}/join`);
      twoHoursLater();
      const people = (await r1('GET', `/ratings/group/${gid}`)).body.people;
      expect(people.map((p) => p.userId)).toEqual([driver.id]);
      expect((await r1('POST', '/ratings', { userId: driver.id, contextType: 'group', contextId: gid, stars: 4 })).status).toBe(201);
      expect((await x('POST', '/ratings', { userId: driver.id, contextType: 'group', contextId: gid, stars: 4 })).status).toBe(403);
      expect((await x('GET', `/ratings/user/${driver.id}`)).body).toEqual({ count: 1, average: 4 });
    });
  });
});
