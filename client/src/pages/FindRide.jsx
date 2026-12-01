import { useState } from 'react';
import { Link } from 'react-router-dom';
import PlaceInput from '../components/PlaceInput.jsx';
import { api } from '../lib/api.js';

export default function FindRide() {
  const [origin, setOrigin] = useState(null);
  const [destination, setDestination] = useState(null);
  const [departsAt, setDepartsAt] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function search(event) {
    event.preventDefault();
    setError('');
    setResult(null);
    const departure = new Date(departsAt);
    if (!origin || !destination || !Number.isFinite(departure.getTime()) || departure.getTime() <= Date.now()) {
      setError('Choose a pickup, destination and future departure time.');
      return;
    }
    setLoading(true);
    // Keep the submitted route with the results for an accurate Uber handoff.
    const request = { origin, destination, departsAt: departure.toISOString() };
    try {
      const trips = await api.searchTrips({
        originLat: origin.lat, originLng: origin.lng,
        destLat: destination.lat, destLng: destination.lng, departsAt: request.departsAt,
      });
      setResult({ trips, request });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card">
      <h1>Find a ride</h1>
      <p className="muted">Find drivers leaving within 15 minutes of your time, with a pickup within 200 meters and a destination within 400 meters.</p>
      <form onSubmit={search}>
        <fieldset disabled={loading} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 14 }}>
          <PlaceInput label="Pickup" value={origin} onChange={setOrigin} />
          <PlaceInput label="Destination" value={destination} onChange={setDestination} />
          <label>Departure time<input type="datetime-local" required value={departsAt} onChange={(event) => setDepartsAt(event.target.value)} /></label>
          <button type="submit">{loading ? 'Searching…' : 'Find rides'}</button>
        </fieldset>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <div aria-live="polite" aria-busy={loading}>
        {result && (result.trips.length ? <>
          <h2>{result.trips.length} {result.trips.length === 1 ? 'ride' : 'rides'} found</h2>
          <p className="muted">Closest departure to your requested time first. Seats are confirmed when you request one.</p>
          <ul className="trip-list">{result.trips.map((trip) => <li className="card" key={trip.id}>
            <strong>{trip.posterName || 'Rutgers driver'}</strong>
            <p>{trip.origin.label} → {trip.destination.label}</p>
            <div className="meta">
              <time dateTime={trip.departsAt}>{new Date(trip.departsAt).toLocaleString()}</time>
              <span>{trip.seatsLeft} {trip.seatsLeft === 1 ? 'seat' : 'seats'} left</span>
<span>
  {trip.pricePerSeatCents == null
    ? 'Price not set'
    : `$${((trip.totalPerRiderCents ?? trip.pricePerSeatCents) / 100).toFixed(2)} / seat`}
</span>            </div>
            <Link to={`/trips/${trip.id}`}>View trip and request a seat →</Link>
          </li>)}</ul>
        </> : <>
          <h2>No driver is going your way. Share an Uber instead</h2>
          <p>Start a group using the same pickup, destination and departure time.</p>
          <Link className="button" to="/groups" state={{ rideSearch: result.request }}>Share an Uber</Link>
        </>)}
      </div>
    </section>
  );
}
