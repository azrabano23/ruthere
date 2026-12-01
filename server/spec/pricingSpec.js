import {
  validateSeatPrice,
  calculateRiderTotalCents,
} from '../src/lib/pricing.js';

import {
  splitFareCents,
} from '../src/lib/trips.js';

import {
  venmoLink,
} from '../src/lib/groupPayments.js';

describe('RUThere pricing', () => {

  it('rejects fares below $3.50', () => {
    expect(validateSeatPrice(349)).toBeTruthy();
  });

  it('accepts the minimum fare', () => {
    expect(validateSeatPrice(350)).toBeFalsy();
  });

  it('accepts the maximum fare', () => {
    expect(validateSeatPrice(1000)).toBeFalsy();
  });

  it('rejects fares above $10', () => {
    expect(validateSeatPrice(1001)).toBeTruthy();
  });

  it('adds the $1 service fee', () => {
    expect(calculateRiderTotalCents(350)).toBe(450);
  });

  it('calculates the maximum rider price', () => {
    expect(calculateRiderTotalCents(1000)).toBe(1100);
  });

  it('splits a $20 Uber fare among four riders', () => {
    expect(splitFareCents(2000, 4))
      .toEqual([500, 500, 500, 500]);
  });

  it('handles uneven fare splits without losing cents', () => {
    const shares = splitFareCents(2000, 3);

    expect(shares).toEqual([667, 667, 666]);

    expect(shares.reduce((a, b) => a + b, 0))
      .toBe(2000);
  });

  it('generates a Venmo payment link', () => {
    const link = venmoLink('testuser', 450);

    expect(link).toContain('testuser');
    expect(link).toContain('amount=4.50');
  });

  it('rejects an empty Venmo username', () => {
    expect(venmoLink('', 450)).toBeNull();
  });

  it('rejects invalid payment amounts', () => {
    expect(venmoLink('testuser', -100)).toBeNull();
  });

});