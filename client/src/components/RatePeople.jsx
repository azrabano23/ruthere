import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/** After a ride leaves, rate the other people on it from 1 to 5 stars. Hidden until then. */
export default function RatePeople({ contextType, contextId }) {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({}); // userId -> stars chosen but not saved
  const [saved, setSaved] = useState({}); // userId -> stars saved this visit
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    // The ratings panel is optional: if it can't load, the rest of the page must still work.
    Promise.resolve().then(() => api.ratingPeople(contextType, contextId)).then((d) => { if (active) setData(d); }).catch(() => {});
    return () => { active = false; };
  }, [contextType, contextId]);

  if (!data || !data.canRate || data.people.length === 0) return null;

  async function save(person) {
    const stars = Number(draft[person.userId] ?? person.stars);
    setError('');
    try {
      await api.rate({ userId: person.userId, contextType, contextId, stars });
      setSaved((s) => ({ ...s, [person.userId]: stars }));
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="card" aria-labelledby={`rate-${contextType}`}>
      <h3 id={`rate-${contextType}`}>Rate the people you rode with</h3>
      {data.people.map((p) => {
        const current = saved[p.userId] ?? draft[p.userId] ?? p.stars ?? '';
        return (
          <div key={p.userId} className="rate-row">
            <label>{p.displayName}
              <select value={current} onChange={(e) => setDraft((d) => ({ ...d, [p.userId]: e.target.value }))}>
                <option value="" disabled>Choose stars</option>
                {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'star' : 'stars'}</option>)}
              </select>
            </label>
            <button type="button" disabled={!current} onClick={() => save(p)}>Save rating</button>
            {saved[p.userId] && <span className="muted" role="status"> Saved</span>}
          </div>
        );
      })}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
