
// In production the API is reached through Vercel's /api rewrite (see vercel.json), so the
// session cookie is first-party. Calling Render directly makes it a cross-site cookie that
// browsers drop, and every request after sign-in fails with "Sign in first".

const BASE = (
  import.meta.env.VITE_API_URL?.trim() ||
  (import.meta.env.DEV ? 'http://localhost:4000' : '/api')
).replace(/\/$/, '');

async function call(path, { method = 'GET', body } = {}) {
  let res;

  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    const timedOut =
      err?.name === 'TimeoutError' ||
      err?.name === 'AbortError';

    throw Object.assign(
      new Error(
        timedOut
          ? 'The server took too long to answer. Please try again.'
          : 'Failed to fetch'
      ),
      { status: 0 }
    );
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw Object.assign(
      new Error(
        data.error ||
        (data.errors ?? []).join(', ') ||
        'Request failed'
      ),
      { data, status: res.status }
    );
  }

  return data;
}

export const api = {
  // Authentication
  requestCode: (email) =>
    call('/auth/request-code', {
      method: 'POST',
      body: { email },
    }),

  verify: (email, code) =>
    call('/auth/verify', {
      method: 'POST',
      body: { email, code },
    }),

  googleSignIn: (credential) =>
    call('/auth/google', {
      method: 'POST',
      body: { credential },
    }),

  me: () => call('/auth/me'),

  socketToken: () => call('/auth/socket-token'),

  updateMe: (patch) =>
    call('/auth/me', {
      method: 'PATCH',
      body: patch,
    }),

  signOut: () =>
    call('/auth/signout', {
      method: 'POST',
    }),

  // Pickup locations
  pickupSpots: () => call('/pickup-spots'),

  // Trips
  trips: () => call('/trips'),

  searchTrips: (query) =>
    call(`/trips/search?${new URLSearchParams(query)}`),

  postTrip: (trip) =>
    call('/trips', {
      method: 'POST',
      body: trip,
    }),

  trip: (id) => call(`/trips/${id}`),

  myTrips: () => call('/trips/mine'),

  requestSeat: (id) =>
    call(`/trips/${id}/request`, {
      method: 'POST',
    }),

  giveUpSeat: (id) =>
    call(`/trips/${id}/request`, {
      method: 'DELETE',
    }),

  cancelTrip: (id) =>
    call(`/trips/${id}`, {
      method: 'DELETE',
    }),

  // Zen: Fare pricing and service fees
  getPricing: () =>
    call('/trips/pricing'),

  suggestPrice: (body) =>
    call('/trips/suggest-price', {
      method: 'POST',
      body,
    }),

  // Driver approval
  driverStatus: () => call('/drivers/me'),

  applyDriver: (body) =>
    call('/drivers/apply', {
      method: 'POST',
      body,
    }),

  pendingDrivers: () =>
    call('/drivers/pending'),

  reviewDriver: (id, action) =>
    call(`/drivers/${id}/${action}`, {
      method: 'POST',
    }),

  // Driver earnings and payment tracking
  earnings: () => call('/trips/earnings'),

  markPayment: (id, riderId) =>
    call(`/trips/${id}/payment`, {
      method: 'POST',
      body: { riderId },
    }),

  // Safety
  safetyResources: () =>
    call('/safety/resources'),

  safetyAlert: (body) =>
    call('/safety/alert', {
      method: 'POST',
      body,
    }),

  // Trust and safety
  myStanding: () => call('/trust/me'),

  reportReasons: () =>
    call('/trust/report-reasons'),

  report: (body) =>
    call('/trust/reports', {
      method: 'POST',
      body,
    }),

  block: (userId) =>
    call('/trust/blocks', {
      method: 'POST',
      body: { userId },
    }),

  unblock: (userId) =>
    call(`/trust/blocks/${userId}`, {
      method: 'DELETE',
    }),

    // RUThere service fee reporting
reportServiceFee: (id) =>
  call(`/trips/${id}/service-fee`, {
    method: 'POST',
  }),

// Shared Uber fare and payments
setGroupFare: (id, fareCents) =>
  call(`/groups/${id}/fare`, {
    method: 'POST',
    body: { fareCents },
  }),

groupPayment: (id, action, riderId) =>
  call(`/groups/${id}/payment`, {
    method: 'POST',
    body: { action, riderId },
  }),
  
  // Shared Uber Groups
  groups: () => call('/groups'),

  group: (id) => call(`/groups/${id}`),

  createGroup: (group) =>
    call('/groups', {
      method: 'POST',
      body: group,
    }),

  joinGroup: (id) =>
    call(`/groups/${id}/join`, {
      method: 'POST',
    }),

  leaveGroup: (id) =>
    call(`/groups/${id}/leave`, {
      method: 'DELETE',
    }),

  lockGroup: (id) =>
    call(`/groups/${id}/lock`, {
      method: 'PATCH',
    }),

  updateGroupMeetingSpot: (id, meetingSpot) =>
    call(`/groups/${id}/meeting-spot`, {
      method: 'PATCH',
      body: { meetingSpot },
    }),
  // Group chat
  groupMessages: (id) => call(`/groups/${id}/messages`),

  sendGroupMessage: (id, text) =>
    call(`/groups/${id}/messages`, {
      method: 'POST',
      body: { text },
    }),

  // Ratings
  ratingPeople: (type, id) => call(`/ratings/${type}/${id}`),

  rate: (body) =>
    call('/ratings', {
      method: 'POST',
      body,
    }),

  ratingSummary: (userId) => call(`/ratings/user/${userId}`),

  // Finishing rides, approving riders, and matching into groups
  finishTrip: (id) => call(`/trips/${id}/finish`, { method: 'POST' }),
  finishGroup: (id) => call(`/groups/${id}/finish`, { method: 'POST' }),
  acceptRider: (tripId, riderId) => call(`/trips/${tripId}/riders/${riderId}/accept`, { method: 'POST' }),
  declineRider: (tripId, riderId) => call(`/trips/${tripId}/riders/${riderId}/decline`, { method: 'POST' }),
  matchGroup: (group) => call('/groups/match', { method: 'POST', body: group }),

  // Admin
  adminReports: () => call('/trust/reports'),
  dismissReport: (id) => call(`/trust/reports/${id}/dismiss`, { method: 'POST' }),
  suspendReported: (id) => call(`/trust/reports/${id}/suspend`, { method: 'POST' }),
  addPickupSpot: (spot) => call('/pickup-spots', { method: 'POST', body: spot }),
  removePickupSpot: (id) => call(`/pickup-spots/${id}`, { method: 'DELETE' }),
};
