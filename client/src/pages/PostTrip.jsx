
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import PlaceInput from '../components/PlaceInput.jsx';

function localTime(minutes) {
  const date = new Date(Date.now() + minutes * 60000);
  date.setMinutes(
    date.getMinutes() - date.getTimezoneOffset()
  );
  return date.toISOString().slice(0, 16);
}

function displayTime(value) {
  return value
    ? new Date(value).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Not selected';
}

function money(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function PostTrip() {
  const navigate = useNavigate();

  const [vehicle, setVehicle] = useState({
    type: 'Sedan',
    make: '',
    model: '',
    color: '',
    plate: '',
    capacity: 4,
  });

  const [origin, setOrigin] = useState(null);
  const [destination, setDestination] = useState(null);

  const [departure, setDeparture] = useState(
    () => localTime(30)
  );

  const [pickup, setPickup] = useState(
    () => localTime(40)
  );

  const [seats, setSeats] = useState(3);
  const [price, setPrice] = useState('3.50');

  const [instructions, setInstructions] = useState('');
  const [requireApproval, setRequireApproval] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [approval, setApproval] = useState(null);
  const [approvalError, setApprovalError] = useState('');

  // RUThere pricing configuration.
  const [minPrice, setMinPrice] = useState(350);
  const [maxPrice, setMaxPrice] = useState(1000);
  const [serviceFee, setServiceFee] = useState(100);

  const [suggestedPrice, setSuggestedPrice] =
    useState(null);

  const [pricingLoading, setPricingLoading] =
    useState(false);

  const [pricingError, setPricingError] =
    useState('');

  const [pricingReady, setPricingReady] =
    useState(false);

  const driverFareCents =
    Math.round(Number(price) * 100);

  const validPrice =
    price.trim() !== '' &&
    /^\d+(\.\d{1,2})?$/.test(price) &&
    Number.isSafeInteger(driverFareCents) &&
    driverFareCents >= minPrice &&
    driverFareCents <= maxPrice;

  const totalPerRiderCents =
    driverFareCents + serviceFee;

  const potentialEarnings =
    driverFareCents * Number(seats);

  useEffect(() => {
    api.driverStatus()
      .then((data) => {
        setApproval(data);

        if (data.application) {
          const a = data.application;

          setVehicle((v) => ({
            ...v,
            capacity: a.seatsAvailable,
            make: a.carMakeModel,
            color: a.carColor,
            plate: a.licensePlate,
          }));

          setSeats((s) =>
            Math.min(s, a.seatsAvailable)
          );
        }
      })
      .catch((e) => setApprovalError(e.message));
  }, []);

  // Load pricing configuration from the server.
  useEffect(() => {
    let active = true;

    api.getPricing()
      .then((data) => {
        if (!active) return;

        setMinPrice(data.minSeatPriceCents);
        setMaxPrice(data.maxSeatPriceCents);
        setServiceFee(data.serviceFeeCents);

        setPrice(
          (data.minSeatPriceCents / 100).toFixed(2)
        );

        setPricingReady(true);
      })
      .catch(() => {
        if (active) {
          setPricingError(
            'Unable to load current pricing. Please refresh.'
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  // Recalculate suggested pricing when route or seats change.
  useEffect(() => {
    setSuggestedPrice(null);

    if (!origin || !destination || !pricingReady) {
      setPricingLoading(false);
      return;
    }

    let active = true;

    setPricingLoading(true);
    setPricingError('');

    api.suggestPrice({
      origin,
      destination,
      seats: Number(seats),
    })
      .then((data) => {
        if (!active) return;

        setSuggestedPrice(data.suggestedPriceCents);
        setMinPrice(data.minSeatPriceCents);
        setMaxPrice(data.maxSeatPriceCents);
        setServiceFee(data.serviceFeeCents);
      })
      .catch(() => {
        if (!active) return;

        setPricingError(
          'Unable to calculate suggested pricing.'
        );
      })
      .finally(() => {
        if (active) setPricingLoading(false);
      });

    return () => {
      active = false;
    };

  }, [origin, destination, seats, pricingReady]);

  function updateVehicle(field, value) {
    setVehicle((current) => ({
      ...current,
      [field]: value,
    }));

    if (field === 'capacity') {
      setSeats((current) =>
        Math.min(current, Number(value))
      );
    }
  }

  async function publishRide(event) {
    event.preventDefault();
    setError('');

    if (!origin || !destination) {
      setError(
        'Choose your pickup location and destination.'
      );
      return;
    }

    if (!pricingReady) {
      setError('Current pricing is unavailable.');
      return;
    }

    if (!validPrice) {
      setError(
        `Driver fare must be between ${money(minPrice)} and ${money(maxPrice)}.`
      );
      return;
    }

    if (new Date(pickup) < new Date(departure)) {
      setError(
        'Rider pickup must be at or after your departure time.'
      );
      return;
    }

    if (
      new Date(pickup) >
      new Date(localTime(14 * 24 * 60))
    ) {
      setError(
        'Pickup must be within the next two weeks.'
      );
      return;
    }

    const vehicleDescription = [
      vehicle.color.trim(),
      vehicle.make.trim(),
      vehicle.model.trim(),
    ].join(' ');

    const notes = [
      `${vehicle.type}: ${vehicleDescription}`,
      `Plate: ${vehicle.plate.trim()}`,
      `Rider pickup: ${displayTime(pickup)}`,
      instructions.trim(),
    ].filter(Boolean).join(' | ');

    if (notes.length > 280) {
      setError(
        'Please shorten your pickup instructions or vehicle details.'
      );
      return;
    }

    setBusy(true);

    try {
      await api.postTrip({
        origin,
        destination,
        departsAt: new Date(departure).toISOString(),
        seats: Number(seats),

        // Store only the driver fare.
        // The backend calculates the service fee.
        pricePerSeatCents: driverFareCents,

        notes,
        requireApproval,
      });

      navigate('/my-trips');

    } catch (err) {
      setError(
        err.data?.errors?.join(' · ') || err.message
      );
    } finally {
      setBusy(false);
    }
  }

  if (approvalError) {
    return <p role="alert">{approvalError}</p>;
  }

  if (!approval) {
    return <p>Checking driver approval…</p>;
  }

  if (
    !approval.isDriverApproved ||
    approval.application?.status !== 'approved'
  ) {
    return (
      <section>
        <h1>Driver approval required</h1>

        <Link to="/driver-apply">
          Apply to drive or check your status
        </Link>
      </section>
    );
  }

  return (
    <section className="driver-page">

      <header className="driver-heading">
        <div>
          <p className="driver-eyebrow">
            YOUR ROUTE. YOUR SCHEDULE.
          </p>

          <h1>Let’s get them there.</h1>

          <p className="muted">
            Your driver dashboard. A few details,
            then you’re on your way.
          </p>
        </div>

        <Link to="/my-trips">
          My posted rides ↗
        </Link>
      </header>

      <form
        className="driver-grid"
        onSubmit={publishRide}
      >

        <div className="driver-sections">

          <section className="card driver-panel">

            <div className="driver-section-heading">
              <span>01</span>

              <div>
                <h2>Your vehicle</h2>

                <p className="muted">
                  Help your riders recognize you at pickup.
                </p>
              </div>
            </div>

            <fieldset className="driver-car-types">

              <legend>What are you driving?</legend>

              {[
                'Sedan',
                'SUV',
                'Hatchback',
                'Minivan',
                'Other',
              ].map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={vehicle.type === type}
                  className={
                    vehicle.type === type ? 'selected' : ''
                  }
                  onClick={() =>
                    updateVehicle('type', type)
                  }
                >
                  {type}
                </button>
              ))}

            </fieldset>

            <div className="row">

              <label>
                Car make

                <input
                  required
                  maxLength={25}
                  placeholder="Toyota"
                  value={vehicle.make}
                  onChange={(e) =>
                    updateVehicle('make', e.target.value)
                  }
                />
              </label>

              <label>
                Car model

                <input
                  required
                  maxLength={25}
                  placeholder="Corolla"
                  value={vehicle.model}
                  onChange={(e) =>
                    updateVehicle('model', e.target.value)
                  }
                />
              </label>

            </div>

            <div className="row">

              <label>
                Car color

                <input
                  required
                  maxLength={20}
                  placeholder="Silver"
                  value={vehicle.color}
                  onChange={(e) =>
                    updateVehicle('color', e.target.value)
                  }
                />
              </label>

              <label>
                License plate

                <input
                  required
                  maxLength={12}
                  placeholder="ABC1234"
                  value={vehicle.plate}
                  onChange={(e) =>
                    updateVehicle(
                      'plate',
                      e.target.value.toUpperCase()
                    )
                  }
                />
              </label>

            </div>

            <div className="row">

              <label>
                Passenger capacity

                <select
                  value={vehicle.capacity}
                  onChange={(e) =>
                    updateVehicle(
                      'capacity',
                      Number(e.target.value)
                    )
                  }
                >
                  {Array.from(
                    {
                      length:
                        approval.application.seatsAvailable,
                    },
                    (_, i) => i + 1
                  ).map((number) => (
                    <option key={number} value={number}>
                      {number} passenger
                      {number > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>

                <small className="muted">
                  Seats with seat belts, excluding you.
                </small>
              </label>

              <label>
                Seats to offer

                <select
                  value={seats}
                  onChange={(e) =>
                    setSeats(Number(e.target.value))
                  }
                >
                  {Array.from(
                    { length: vehicle.capacity },
                    (_, i) => i + 1
                  ).map((number) => (
                    <option key={number} value={number}>
                      {number} available seat
                      {number > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              </label>

            </div>

          </section>

          <section className="card driver-panel">

            <div className="driver-section-heading">
              <span>02</span>

              <div>
                <h2>Your route & timing</h2>

                <p className="muted">
                  Campus, off campus, and the train home.
                </p>
              </div>
            </div>

            <div className="row">

              <PlaceInput
                label="Pickup location"
                value={origin}
                onChange={setOrigin}
              />

              <PlaceInput
                label="Destination"
                value={destination}
                onChange={setDestination}
              />

            </div>

            <div className="row">

              <label>
                You’re leaving at

                <input
                  required
                  type="datetime-local"
                  min={localTime(10)}
                  max={localTime(14 * 24 * 60)}
                  value={departure}
                  onChange={(e) =>
                    setDeparture(e.target.value)
                  }
                />

                <small className="muted">
                  When you start driving. Times are local.
                </small>

              </label>

              <label>
                Rider pickup at

                <input
                  required
                  type="datetime-local"
                  min={departure}
                  max={localTime(14 * 24 * 60)}
                  value={pickup}
                  onChange={(e) =>
                    setPickup(e.target.value)
                  }
                />

                <small className="muted">
                  When riders should meet you.
                </small>

              </label>

            </div>

            <label>
              Pickup instructions (optional)

              <textarea
                rows={3}
                maxLength={80}
                placeholder="Meet outside the main entrance."
                value={instructions}
                onChange={(e) =>
                  setInstructions(e.target.value)
                }
              />

            </label>

            <label className="check-row">
              <input
                type="checkbox"
                checked={requireApproval}
                onChange={(e) => setRequireApproval(e.target.checked)}
              />
              {' '}I want to approve each rider before they get a seat
            </label>

          </section>

          <section className="card driver-panel">

            <div className="driver-section-heading">
              <span>03</span>

              <div>
                <h2>Your fare & earnings</h2>

                <p className="muted">
                  Set an affordable price for your riders.
                </p>
              </div>
            </div>

            <label>
              Driver fare per seat ($)

              <input
                required
                type="number"
                min={minPrice / 100}
                max={maxPrice / 100}
                step="0.01"
                value={price}
                onChange={(e) =>
                  setPrice(e.target.value)
                }
              />

              <small className="muted">
                Minimum {money(minPrice)}.
                Maximum {money(maxPrice)}.
              </small>

            </label>

            {pricingLoading && (
              <p className="muted">
                Calculating suggested fare…
              </p>
            )}

            {pricingError && (
              <p className="error" role="alert">
                {pricingError}
              </p>
            )}

            {suggestedPrice !== null && (
              <div className="card">

                <p className="muted">
                  Suggested driver fare
                </p>

                <h2>{money(suggestedPrice)}</h2>

                <button
                  type="button"
                  onClick={() =>
                    setPrice(
                      (suggestedPrice / 100).toFixed(2)
                    )
                  }
                >
                  Use suggested price
                </button>

              </div>
            )}

            {!validPrice && (
              <p className="error" role="alert">
                Enter a driver fare between
                {' '}{money(minPrice)} and
                {' '}{money(maxPrice)}.
              </p>
            )}

            <dl className="facts">

              <dt>Driver fare per seat</dt>
              <dd>
                {validPrice
                  ? money(driverFareCents)
                  : '—'}
              </dd>

              <dt>RUThere service fee</dt>
              <dd>{money(serviceFee)}</dd>

              <dt>
                <strong>Total per rider</strong>
              </dt>

              <dd>
                <strong>
                  {validPrice
                    ? money(totalPerRiderCents)
                    : '—'}
                </strong>
              </dd>

              <dt>Potential driver earnings</dt>
              <dd>
                {validPrice
                  ? money(potentialEarnings)
                  : '—'}
              </dd>

            </dl>

            <p className="muted">
              RUThere charges each rider a
              {' '}{money(serviceFee)} service fee.
              This fee is separate from your earnings.
            </p>

            <small className="muted">
              Estimated earnings assume all offered
              seats are booked and paid.
            </small>

          </section>

        </div>

        <aside className="card driver-summary">

          <p className="driver-eyebrow">
            YOUR RIDE, AT A GLANCE
          </p>

          <svg
            className="driver-car-art"
            viewBox="0 0 300 140"
            aria-hidden="true"
          >

            <path
              d="M35 85 65 76 89 40h105l35 36 31 10v30H35Z"
              fill="var(--wash, #eed5d2)"
              stroke="var(--red)"
              strokeWidth="3"
            />

            <path
              d="m94 49-18 28h132l-28-28Z"
              fill="var(--paper)"
              stroke="var(--red)"
              strokeWidth="2"
            />

            <path
              d="M140 49v28"
              stroke="var(--red)"
              strokeWidth="2"
            />

            <circle
              cx="82"
              cy="115"
              r="16"
              fill="var(--ink)"
            />

            <circle
              cx="217"
              cy="115"
              r="16"
              fill="var(--ink)"
            />

            <circle
              cx="82"
              cy="115"
              r="7"
              fill="var(--paper)"
            />

            <circle
              cx="217"
              cy="115"
              r="7"
              fill="var(--paper)"
            />

          </svg>

          <h2>
            {vehicle.make || vehicle.model
              ? `${vehicle.make} ${vehicle.model}`
              : 'Your next shared ride'}
          </h2>

          <p className="muted">
            {vehicle.color || 'Car color'}
            {' · '}
            {vehicle.type}
          </p>

          <div className="driver-plate">
            {vehicle.plate || 'YOUR PLATE'}
          </div>

          <div className="driver-route">

            <strong>
              ○ {origin?.label || 'Choose pickup'}
            </strong>

            <span>↓</span>

            <strong>
              ● {destination?.label || 'Choose destination'}
            </strong>

          </div>

          <dl className="facts">

            <dt>Leaving</dt>
            <dd>{displayTime(departure)}</dd>

            <dt>Rider pickup</dt>
            <dd>{displayTime(pickup)}</dd>

            <dt>Seats offered</dt>
            <dd>{seats}</dd>

            <dt>Driver fare</dt>
            <dd>
              {validPrice
                ? money(driverFareCents)
                : '—'}
            </dd>

            <dt>Service fee per rider</dt>
            <dd>{money(serviceFee)}</dd>

            <dt>Total per rider</dt>
            <dd>
              <strong>
                {validPrice
                  ? money(totalPerRiderCents)
                  : '—'}
              </strong>
            </dd>

            <dt>Potential earnings</dt>
            <dd>
              <strong>
                {validPrice
                  ? money(potentialEarnings)
                  : '—'}
              </strong>
            </dd>

          </dl>

          <button
            className="driver-publish"
            disabled={
              busy ||
              !origin ||
              !destination ||
              !validPrice ||
              !pricingReady
            }
          >
            {busy ? 'Publishing…' : 'Publish ride →'}
          </button>

          <p className="driver-footnote">
            Review your details before making this
            ride available.
          </p>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}

        </aside>

      </form>

    </section>
  );
}
