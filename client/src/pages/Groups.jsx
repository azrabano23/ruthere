import { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { api } from '../lib/api.js';

export default function Groups() {
  const rideSearch = useLocation().state?.rideSearch;
  const initialDeparture = rideSearch?.departsAt ? new Date(rideSearch.departsAt) : null;
  const localDeparture = initialDeparture && Number.isFinite(initialDeparture.getTime())
    ? new Date(initialDeparture.getTime() - initialDeparture.getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Form state
  const [meetingSpot, setMeetingSpot] = useState(rideSearch?.origin?.label ?? '');
  const [destination, setDestination] = useState(rideSearch?.destination?.label ?? '');
  const [departsAt, setDepartsAt] = useState(localDeparture);
  const [submitting, setSubmitting] = useState(false);

  const navigate = useNavigate();

  useEffect(() => {
    api.groups()
      .then(setGroups)
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleMatch() {
    setError('');
    if (!meetingSpot.trim() || !destination.trim() || !departsAt) { setError('Fill in the meeting spot, destination and departure time first.'); return; }
    setSubmitting(true);
    try {
      const res = await api.matchGroup({ meetingSpot, destination, departsAt });
      navigate(`/groups/${res.group.id}`);
    } catch (err) {
      setError(err.data?.errors?.join(' · ') || err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const created = await api.createGroup({ meetingSpot, destination, departsAt });
      navigate(`/groups/${created.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <h2>Shared Uber Groups</h2>
      <p>Team up with up to 4 Rutgers students to split an Uber or Lyft fare.</p>

      <form onSubmit={handleCreate} style={{ marginBottom: '2rem' }}>
        <h3>Start a New Group</h3>
        <div>
          <label>
            Meeting Spot
            <input
              type="text"
              placeholder="e.g., College Ave Student Center"
              value={meetingSpot}
              onChange={(e) => setMeetingSpot(e.target.value)}
              required
            />
          </label>
        </div>
        <div>
          <label>
            Destination
            <input
              type="text"
              placeholder="e.g., Newark Airport (EWR) Terminal A"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              required
            />
          </label>
        </div>
        <div>
          <label>
            Departure Time
            <input
              type="datetime-local"
              value={departsAt}
              onChange={(e) => setDepartsAt(e.target.value)}
              required
            />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create Group'}
        </button>
        {' '}
        <button type="button" disabled={submitting} onClick={handleMatch}>
          Find me a group
        </button>
        <p className="muted">"Find me a group" puts you in an open group with the same meeting spot and destination, leaving within 15 minutes of your time, or starts one if there isn't any.</p>
      </form>

      <h3>Active Groups</h3>
      {loading ? (
        <p>Loading groups…</p>
      ) : groups.length === 0 ? (
        <p>No active Uber groups yet. Start one above!</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {groups.map((g) => (
            <li key={g.id} style={{ border: '1px solid #ddd', padding: '1rem', marginBottom: '0.75rem', borderRadius: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{g.meetingSpot} → {g.destination}</strong>
                <span>{g.status.toUpperCase()} ({g.members?.length ?? 0}/{g.maxCapacity})</span>
              </div>
              <p style={{ margin: '0.4rem 0' }}>
                Departs: {new Date(g.departureTime ?? g.departsAt).toLocaleString()}
              </p>
              <Link to={`/groups/${g.id}`}>View &amp; Join →</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
