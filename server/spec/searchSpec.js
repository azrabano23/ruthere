import { createApp } from '../src/app.js';
import { createStore } from '../src/db/store.js';
import { signSession } from '../src/lib/auth.js';

describe('ride search API', () => {
  let store, server, base, rider, driver, cookie, query, at;
  const origin = { label: 'College Ave', lat: 40.503, lng: -74.4516 };
  const destination = { label: 'Busch', lat: 40.5234, lng: -74.4582 };
  beforeEach(async () => {
    delete process.env.DATABASE_URL;
    store = await createStore();
    rider = await store.users.create({ email: 'rider@scarletmail.rutgers.edu' });
    driver = await store.users.create({ email: 'driver@scarletmail.rutgers.edu' });
    await store.users.update(driver.id, { displayName: 'Test Driver' });
    cookie = `session=${signSession(rider)}`;
    const now = Date.now();
    at = (minutes) => new Date(now + minutes * 60_000).toISOString();
    query = { originLat: origin.lat, originLng: origin.lng, destLat: destination.lat, destLng: destination.lng, departsAt: at(60) };
    server = createApp(store).listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(async () => { await new Promise((resolve) => server.close(resolve)); });
  const search = (base, query, cookie) => fetch(`${base}/trips/search?${new URLSearchParams(query)}`, { headers: { cookie } });
  async function trip(overrides = {}) {
    return store.trips.create({ posterId: driver.id, origin, destination, departsAt: at(65), seats: 2, pricePerSeatCents: 600, ...overrides });
  }

  it('searches four seeded trips, orders by closest departure and includes driver, live seats and price', async () => {
    const farther = await trip({ departsAt: at(50) });
    const closest = await trip({ departsAt: at(61) });
    await trip({ origin: { ...origin, lat: origin.lat + 0.01 } });
    await trip({ departsAt: at(80) });
    await store.reservations.reserve(closest.id, 'another-rider');
    const res = await search(base, query, cookie);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.map((t) => t.id)).toEqual([closest.id, farther.id]);
    expect(body[0].posterName).toBe('Test Driver');
    expect(body[0].seatsLeft).toBe(1);
    expect(body[0].pricePerSeatCents).toBe(600);
  });

  it('excludes full and self-posted trips and returns an empty array', async () => {
    const full = await trip({ seats: 1 });
    await store.reservations.reserve(full.id, 'another-rider');
    await trip({ posterId: rider.id });
    expect(await (await search(base, query, cookie)).json()).toEqual([]);
  });

  it('hides blocked drivers in either direction', async () => {
    await trip();
    await store.blocks.add(rider.id, driver.id);
    expect(await (await search(base, query, cookie)).json()).toEqual([]);
    await store.blocks.remove(rider.id, driver.id);
    await store.blocks.add(driver.id, rider.id);
    expect(await (await search(base, query, cookie)).json()).toEqual([]);
  });

  it('requires sign-in and validates missing, blank, invalid and past search values', async () => {
    expect((await search(base, query, '')).status).toBe(401);
    for (const patch of [{ originLat: '' }, { originLat: 91 }, { destLng: 'bad' }, { departsAt: at(-1) }, { departsAt: 'bad' }]) {
      expect((await search(base, { ...query, ...patch }, cookie)).status).toBe(400);
    }
    const { destLat, ...missing } = query;
    expect((await search(base, missing, cookie)).status).toBe(400);
  });

  it('passes store failures to the error handler', async () => {
    spyOn(store.trips, 'listUpcoming').and.rejectWith(new Error('Search unavailable'));
    spyOn(console, 'error');
    const res = await search(base, query, cookie);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('Search unavailable');
  });
});
