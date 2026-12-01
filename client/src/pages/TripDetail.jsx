import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import SafetyPanel from '../components/SafetyPanel.jsx';
import PickupMap from '../components/PickupMap.jsx';
import ReportBlock from '../components/ReportBlock.jsx';
import { onEvent, watchTrip, describeEvent } from '../lib/realtime.js';

function strikeNote({ strike, strikes, suspendedUntil }) {
  if (!strike) return 'You gave up your seat.';
  if (suspendedUntil) return `You gave up your seat less than an hour before departure. That's your third strike in 30 days, so you can't request rides until ${fmt(suspendedUntil)}.`;
  return `You gave up your seat less than an hour before departure, so you got a strike (${strikes} of 3 in 30 days). Three strikes pause ride requests for a week.`;
}

const fmt = (iso) => new Date(iso).toLocaleString([], {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
});

export default function TripDetail(props) {
  const { id } = useParams();

  return <TripDetailContent key={id} id={id} {...props} />;
}

function TripDetailContent({ id, user, onUserChange }) {
  const [trip, setTrip] = useState(undefined);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const [loadError, setLoadError] = useState('');

  async function giveUpSeat() {
    if (cancelled || !trip) return;
    if (!confirm('Give up your seat? Someone else can take it.')) return;

    setBusy(true);
    setMsg('');

    try {
      const r = await api.giveUpSeat(trip.id);

      setTrip((current) => current ? {
        ...current,
        joined: false,
        seatsLeft: r.seatsLeft,
        people: []
      } : current);

      setMsg(strikeNote(r));
    } catch (err) {
      if (err.status === 404 || err.status === 410) {
        setTrip(null);
      } else {
        setMsg(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function requestSeat() {
    if (cancelled || !trip) return;

    setBusy(true);
    setMsg('');

    try {
      const { seatsLeft } = await api.requestSeat(trip.id);

      const fresh = await api.trip(trip.id).catch((err) => {
        if (err.status === 404 || err.status === 410) throw err;
        return null;
      });

      setTrip((current) => current ? {
        ...current,
        ...(fresh ?? {}),
        joined: true,
        seatsLeft
      } : current);

      setMsg("You're in. The pickup spot and the group's details will show here.");
    } catch (err) {
      if (err.status === 404 || err.status === 410) {
        setTrip(null);
      } else {
        setMsg(err.message);

        if (err.data?.reason === 'full') {
          setTrip((current) => current ? {
            ...current,
            seatsLeft: 0
          } : current);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    let wasCancelled = false;
    let requestNumber = 0;

    async function reloadTrip() {
      const currentRequest = ++requestNumber;

      try {
        const fresh = await api.trip(id);

        if (!active || wasCancelled || currentRequest !== requestNumber) return;

        setTrip(fresh);
        setLoadError('');
      } catch (err) {
        if (!active || wasCancelled || currentRequest !== requestNumber) return;

        if (err.status === 404 || err.status === 410) {
          setTrip(null);
        } else {
          setLoadError(err.message || 'Unable to load trip.');
        }
      }
    }

    const stopListening = onEvent((e) => {
      const matchesTrip = String(e.tripId) === String(id);

      // Handle cancellation immediately.
      if (
        matchesTrip &&
        e.type === 'trip_cancelled' &&
        (e.channel === 'trip' || e.channel === 'notice')
      ) {
        wasCancelled = true;
        requestNumber++;

        setCancelled(true);
        setBusy(false);
        setMsg('');
        setLoadError('');
        setLive('');

        return;
      }

      if (wasCancelled) return;

      if (e.channel === 'trip' && !matchesTrip) return;

      if (
        e.channel === 'trip' ||
        e.channel === 'reconnected'
      ) {
        reloadTrip();

        const text = e.channel === 'trip'
          ? describeEvent(e)
          : null;

        if (text) setLive(text);
      }
    });

    reloadTrip();

    return () => {
      active = false;
      stopListening();
    };
  }, [id]);

  // Ask to watch again once the rider joins: the server only lets people on the trip watch it.
  const joined = !!trip?.joined;
  useEffect(() => watchTrip(id), [id, joined]);

  // Show a permanent cancellation message.
  if (cancelled) {
    return (
      <section className="card narrow">
        <h1>Trip canceled</h1>

        <p className="live" role="status">
          This trip has been canceled by the driver.
        </p>

        {trip?.origin?.label && trip?.destination?.label && (
          <p className="muted">
            {trip.origin.label} → {trip.destination.label}
          </p>
        )}

        <p>
          This ride is no longer available, and any
          reservation for this trip is no longer valid.
        </p>

        <Link className="button" to="/trips">
          Back to available trips
        </Link>
      </section>
    );
  }

  if (trip === undefined && loadError) {
    return (
      <section className="card narrow">
        <h1>Unable to load trip</h1>
        <p>{loadError}</p>

        <button onClick={() => window.location.reload()}>
          Try again
        </button>

        <p>
          <Link to="/trips">Back to trips</Link>
        </p>
      </section>
    );
  }

  if (trip === undefined) return <p>Loading…</p>;

  if (trip === null) {
    return (
      <section className="card narrow">
        <h1>Trip unavailable</h1>

        <p>
          This trip may have been canceled or is no longer available.
        </p>

        <Link className="button" to="/trips">
          Back to available trips
        </Link>
      </section>
    );
  }

  const mine = trip.posterId === user?.id;

  return (
    <section className="card narrow">
      <Link to="/trips" className="muted">
        ← All trips
      </Link>

      <h1>
        {trip.origin.label} → {trip.destination.label}
      </h1>

      <dl className="facts">
        <dt>Leaving</dt>
        <dd>{fmt(trip.departsAt)}</dd>

        <dt>Open seats</dt>
        <dd>{trip.seatsLeft} of {trip.seats}</dd>

        <dt>Price</dt>
        <dd>
          {trip.pricePerSeatCents == null
            ? 'Split the fare evenly'
            : `$${(trip.pricePerSeatCents / 100).toFixed(2)} per seat`}
        </dd>

        <dt>Posted by</dt>
        <dd>
          {mine
            ? 'You'
            : (trip.posterName ?? 'A verified Rutgers student')}
        </dd>

        {trip.notes && (
          <>
            <dt>Notes</dt>
            <dd>{trip.notes}</dd>
          </>
        )}
      </dl>

      <PickupMap place={trip.origin} preview />

      {!mine && !trip.joined && (
        <button
          disabled={busy || trip.seatsLeft <= 0}
          onClick={requestSeat}
        >
          {trip.seatsLeft <= 0
            ? 'Trip is full'
            : 'Request a seat'}
        </button>
      )}

      {!mine && trip.joined && (
        <>
          <p>
            <strong>You have a seat on this trip.</strong>
          </p>

          <button
            className="danger"
            disabled={busy}
            onClick={giveUpSeat}
          >
            Give up my seat
          </button>
        </>
      )}

      {mine && (
        <Link className="button" to="/my-trips">
          Manage in My trips
        </Link>
      )}

      {msg && <p className="muted">{msg}</p>}

      {live && (
        <p className="live" role="status">
          {live}
        </p>
      )}

      {loadError && (
        <p className="muted" role="status">
          Unable to refresh trip details. {loadError}
        </p>
      )}

      {(mine || trip.joined) && (
        <SafetyPanel
          trip={trip}
          user={user}
          onUserChange={onUserChange}
        />
      )}

      {(mine || trip.joined) && (
        <ReportBlock
          people={trip.people ?? []}
          tripId={trip.id}
          onBlocked={(p) => setTrip((current) => current ? {
            ...current,
            people: (current.people ?? []).filter(
              (x) => x.id !== p.id
            )
          } : current)}
        />
      )}
    </section>
  );
}