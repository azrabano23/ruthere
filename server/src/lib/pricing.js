
function readCents(name, fallback) {
    const value = Number(process.env[name] ?? fallback);

    if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid pricing configuration: ${name}`);
    }

    return value;
}

export function getMinSeatPriceCents() {
    return readCents('MIN_SEAT_PRICE_CENTS', 350);
}

export function getMaxSeatPriceCents() {
    const maximum = readCents('MAX_SEAT_PRICE_CENTS', 1000);

    if (maximum < getMinSeatPriceCents()) {
    throw new Error('Maximum fare cannot be below minimum fare');
    }

    return maximum;
}

export function getServiceFeeCents() {
    return readCents('SERVICE_FEE_CENTS', 100);
}

// Calculate straight-line distance in miles.
export function distanceMiles(origin, destination) {
    const R = 3958.8;
  const rad = degrees => degrees * Math.PI / 180;

    const dLat = rad(destination.lat - origin.lat);
    const dLng = rad(destination.lng - origin.lng);

    const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(origin.lat)) *
    Math.cos(rad(destination.lat)) *
    Math.sin(dLng / 2) ** 2;

  return 2 * R * Math.asin(Math.sqrt(Math.min(1, a)));
}

// Suggested driver fare based on distance and seats.
export function suggestPriceCents(
    origin,
    destination,
    seats = 1,
    cap = getMaxSeatPriceCents()
) {
    const minimum = getMinSeatPriceCents();

    if (!Number.isSafeInteger(seats) || seats < 1) {
    throw new Error('Invalid seat count');
    }

    if (!Number.isSafeInteger(cap) || cap < minimum) {
    throw new Error('Invalid fare cap');
    }

    const miles = distanceMiles(origin, destination);
    const estimatedCost = 100 + miles * 75;
    const suggested = Math.round(estimatedCost / seats);

    return Math.min(
    cap,
    Math.max(minimum, suggested)
    );
}

// Validate the driver's requested fare.
export function validateSeatPrice(
    price,
    cap = getMaxSeatPriceCents()
) {
    const minimum = getMinSeatPriceCents();

    if (!Number.isSafeInteger(price)) {
    return 'Enter a valid driver fare';
    }

    if (price < minimum) {
    return `Driver fare must be at least $${(minimum / 100).toFixed(2)}`;
    }

    if (price > cap) {
    return `Driver fare cannot exceed $${(cap / 100).toFixed(2)}`;
    }

    return null;
}

// Driver fare plus RUThere service fee.
export function calculateRiderTotalCents(pricePerSeatCents) {
    const error = validateSeatPrice(pricePerSeatCents);

    if (error) {
    throw new Error(error);
    }

    return pricePerSeatCents + getServiceFeeCents();
}

// Calculate driver earnings and platform revenue.
export function calculatePaymentBreakdown(
    pricePerSeatCents,
    riderCount
) {
    if (!Number.isSafeInteger(riderCount) || riderCount < 0) {
    throw new Error('Invalid rider count');
    }

    const serviceFeeCents = getServiceFeeCents();

    const totalPerRiderCents =
    calculateRiderTotalCents(pricePerSeatCents);

    return {
    pricePerSeatCents,
    serviceFeeCents,
    totalPerRiderCents,

    driverEarningsCents:
      pricePerSeatCents * riderCount,

    platformRevenueCents:
      serviceFeeCents * riderCount,

    totalCollectedCents:
      totalPerRiderCents * riderCount,
    };
}
