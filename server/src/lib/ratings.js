// Ratings (nice-to-have story): after a ride, people who shared it can rate each other 1 to 5 stars.
// These are pure rules so they can be tested without a database.
export const RATING_CONTEXTS = ['trip', 'group'];
export const MAX_COMMENT_LENGTH = 300;

export function validateRating({ stars, comment } = {}) {
  const errors = [];
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) errors.push('Stars must be a whole number from 1 to 5');
  const text = typeof comment === 'string' ? comment.trim() : '';
  if (text.length > MAX_COMMENT_LENGTH) errors.push(`Comments can be up to ${MAX_COMMENT_LENGTH} characters`);
  return { errors, comment: text };
}

/**
 * May raterId rate ratedId? Both must have been on the ride, it must have left already,
 * and you cannot rate yourself. participantIds is everyone on the trip (driver and riders) or group.
 */
export function decideRating({ raterId, ratedId, participantIds, departsAt, now = Date.now() }) {
  if (raterId === ratedId) return { ok: false, reason: 'self' };
  if (!participantIds.includes(raterId) || !participantIds.includes(ratedId)) return { ok: false, reason: 'not_participant' };
  if (!(Date.parse(departsAt) <= now)) return { ok: false, reason: 'not_departed' };
  return { ok: true };
}

export const RATING_MESSAGES = {
  self: "You can't rate yourself",
  not_participant: 'You can only rate people you rode with',
  not_departed: 'You can rate people after the ride has left',
};
