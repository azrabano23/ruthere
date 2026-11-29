import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import SafetyPanel from '../components/SafetyPanel.jsx';
import PickupMap from '../components/PickupMap.jsx';
import ReportBlock from '../components/ReportBlock.jsx';
import { onEvent, watchTrip, describeEvent } from '../lib/realtime.js';

/** What to tell someone who just gave up a seat, including a late-cancel strike if they got one. */
function strikeNote({ strike, strikes, suspendedUntil }) {
  if (!strike) return 'You gave up your seat.';
  if (suspendedUntil) return `You gave up your seat less than an hour before departure. That's your third strike in 30 days, so you can't request rides until ${fmt(suspendedUntil)}.`;
  return `You gave up your seat less than an hour before departure, so you got a strike (${strikes} of 3 in 30 days). Three strikes pause ride requests for a week.`;
}

const fmt = (iso) => new Date(iso).toLocaleString([], { weekday: 'long', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function TripDetail({ user, onUserChange }) {
  const { id } = useParams();
  const [trip, setTrip] = useState(undefined);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function giveUpSeat() {
    if (!confirm('Give up your seat? Someone else can take it.')) return;
    setBusy(true); setMsg('');
    try {
      const r = await api.giveUpSeat(trip.id);
      setTrip({ ...trip, joined: false, seatsLeft: r.seatsLeft, people: [] });
      setMsg(strikeNote(r));
    } catch (err) { setMsg(err.message); } finally { setBusy(false); }
  }

  async function requestSeat() {
    setBusy(true); setMsg('');
    try {
      const { seatsLeft } = await api.requestSeat(trip.id);
      // Reload so the "People on this trip" list (for reporting or blocking) appears straight away.
      const fresh = await api.trip(trip.id).catch(() => null);
      setTrip({ ...trip, ...(fresh ?? {}), joined: true, seatsLeft });
      setMsg("You're in. The pickup spot and the group's details will show here.");
    } catch (err) {
      setMsg(err.message);
      if (err.data?.reason === 'full') setTrip({ ...trip, seatsLeft: 0 });
    } finally { setBusy(false); }
  }

  useEffect(() => { api.trip(id).then(setTrip).catch(() => setTrip(null)); }, [id]);

  // Live updates: reload when a seat changes hands, the driver cancels, or the socket comes back after a sleep.
  const [live, setLive] = useState('');
  // Ask to watch again once the rider joins: the server only lets people on the trip watch it.
  const joined = !!trip?.joined;
  useEffect(() => watchTrip(id), [id, joined]);
  useEffect(() => {
    const stopListening = onEvent((e) => {
      if (e.channel === 'trip' && e.tripId !== id) return;
      if (e.channel === 'trip' || e.channel === 'reconnected') {
        api.trip(id).then((fresh) => setTrip((t) => (t ? { ...t, ...fresh } : fresh))).catch(() => {});
        const text = e.channel === 'trip' ? describeEvent(e) : null;
        if (text) setLive(text);
      }
    });
    return stopListening;
  }, [id]);

  if (trip === undefined) return <p>Loading…</p>;
  if (trip === null) return <section className="card"><p>Trip not found.</p><Link to="/trips">Back to trips</Link></section>;

  const mine = trip.posterId === user?.id;

  return (
    <section className="card narrow">
      <Link to="/trips" className="muted">← All trips</Link>
      <h1>{trip.origin.label} → {trip.destination.label}</h1>
      <dl className="facts">
        <dt>Leaving</dt><dd>{fmt(trip.departsAt)}</dd>
        <dt>Open seats</dt><dd>{trip.seatsLeft} of {trip.seats}</dd>
        <dt>Price</dt><dd>{trip.pricePerSeatCents == null ? 'Split the fare evenly' : `$${(trip.pricePerSeatCents / 100).toFixed(2)} per seat`}</dd>
        <dt>Posted by</dt><dd>{mine ? 'You' : (trip.posterName ?? 'A verified Rutgers student')}</dd>
        {trip.notes && <><dt>Notes</dt><dd>{trip.notes}</dd></>}
      </dl>
      <PickupMap place={trip.origin} preview />
      {!mine && !trip.joined && <button disabled={busy || trip.seatsLeft <= 0} onClick={requestSeat}>{trip.seatsLeft <= 0 ? 'Trip is full' : 'Request a seat'}</button>}
      {!mine && trip.joined && (<>
        <p><strong>You have a seat on this trip.</strong></p>
        <button className="danger" disabled={busy} onClick={giveUpSeat}>Give up my seat</button>
      </>)}
      {mine && <Link className="button" to="/my-trips">Manage in My trips</Link>}
      {msg && <p className="muted">{msg}</p>}
      {live && <p className="live" role="status">{live}</p>}
      {(mine || trip.joined) && <SafetyPanel trip={trip} user={user} onUserChange={onUserChange} />}
      {(mine || trip.joined) && (
        <ReportBlock people={trip.people} tripId={trip.id} onBlocked={(p) => setTrip({ ...trip, people: trip.people.filter((x) => x.id !== p.id) })} />
      )}
    </section>
  );
}
