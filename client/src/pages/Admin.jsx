import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/** Admin screen: review reported users, and edit the list of campus pickup spots. */
export default function Admin() {
  return (
    <section className="card">
      <h1>Admin</h1>
      <Reports />
      <Spots />
    </section>
  );
}

function Reports() {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setReports((await api.adminReports()).reports); setError(''); } catch (e) { setError(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function act(fn) {
    setBusy(true); setError('');
    try { await fn(); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  return (
    <div aria-labelledby="admin-reports">
      <h2 id="admin-reports">Reported users</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {reports === null && !error && <p>Loading…</p>}
      {reports?.length === 0 && <p className="muted">No open reports.</p>}
      {reports?.map((r) => (
        <div key={r.id} className="card admin-report">
          <p><strong>{r.reported.name}</strong> ({r.reported.email}) was reported by {r.reporter.name}</p>
          <p>Reason: {r.reasonLabel}</p>
          {r.details && <p className="muted">{r.details}</p>}
          <button disabled={busy} onClick={() => act(() => api.dismissReport(r.id))}>Dismiss</button>
          {' '}
          <button className="danger" disabled={busy} onClick={() => confirm(`Suspend ${r.reported.name} for a week?`) && act(() => api.suspendReported(r.id))}>Suspend for a week</button>
        </div>
      ))}
    </div>
  );
}

function Spots() {
  const [spots, setSpots] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ label: '', campus: '', lat: '', lng: '' });
  const [busy, setBusy] = useState(false);

  async function load() { try { setSpots(await api.pickupSpots()); } catch (e) { setError(e.message); } }
  useEffect(() => { load(); }, []);

  async function add(e) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      await api.addPickupSpot({ ...form, lat: Number(form.lat), lng: Number(form.lng) });
      setForm({ label: '', campus: '', lat: '', lng: '' });
      await load();
    } catch (err) { setError(err.data?.errors?.join(' · ') || err.message); } finally { setBusy(false); }
  }
  async function remove(spot) {
    if (!confirm(`Remove ${spot.label}?`)) return;
    setBusy(true); setError('');
    try { await api.removePickupSpot(spot.id); await load(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div aria-labelledby="admin-spots">
      <h2 id="admin-spots">Pickup spots</h2>
      {error && <p className="error" role="alert">{error}</p>}
      <ul>
        {(spots ?? []).map((s) => (
          <li key={s.id}>
            {s.label} <span className="muted">· {s.campus}</span>{' '}
            <button className="linkish" disabled={busy} onClick={() => remove(s)} aria-label={`Remove ${s.label}`}>Remove</button>
          </li>
        ))}
      </ul>
      <form onSubmit={add}>
        <h3>Add a spot</h3>
        <label>Name<input value={form.label} onChange={set('label')} required /></label>
        <label>Campus<input value={form.campus} onChange={set('campus')} required /></label>
        <label>Latitude<input value={form.lat} onChange={set('lat')} inputMode="decimal" required /></label>
        <label>Longitude<input value={form.lng} onChange={set('lng')} inputMode="decimal" required /></label>
        <button type="submit" disabled={busy}>Add spot</button>
      </form>
    </div>
  );
}
