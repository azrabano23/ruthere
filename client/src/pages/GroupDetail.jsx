
import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { onEvent, watchGroup, describeEvent } from '../lib/realtime.js';
import GroupChat from '../components/GroupChat.jsx';
import RatePeople from '../components/RatePeople.jsx';
import PickupMap from '../components/PickupMap.jsx';

function money(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function GroupDetail({ user }) {
  const { id } = useParams();

  const [group, setGroup] = useState(null);
  const [spotInput, setSpotInput] = useState('');
  const [fareInput, setFareInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState('');
  const [spots, setSpots] = useState([]);

  useEffect(() => {
    let active = true;

    api.group(id)
      .then((g) => {
        if (!active) return;

        setGroup(g);
        setSpotInput(g.meetingSpot);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });

    return () => {
      active = false;
    };
  }, [id]);

  // Pickup spots with coordinates, so the meeting spot can open on a map.
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => api.pickupSpots()).then((s) => { if (active && Array.isArray(s)) setSpots(s); }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Live updates: when someone joins, leaves, locks or enters the fare, reload the group.
  const isMemberNow = !!group?.members?.some((m) => m.userId === user.id);
  useEffect(() => {
    if (!isMemberNow) return undefined;
    const stopWatching = watchGroup(id);
    const stopListening = onEvent((e) => {
      if (e.channel === 'reconnected' || (e.channel === 'group' && String(e.groupId) === String(id) && e.type !== 'group_message')) {
        api.group(id).then((g) => { setGroup(g); setSpotInput(g.meetingSpot); }).catch(() => {});
        const text = e.channel === 'group' ? describeEvent(e) : null;
        if (text) setLive(text);
      }
    });
    return () => { stopWatching(); stopListening(); };
  }, [id, isMemberNow]);

  if (error && !group) {
    return <p className="error">{error}</p>;
  }

  if (!group) {
    return <p>Loading group…</p>;
  }

  const members = group.members ?? [];

  const isMember = members.some(
    (m) => m.userId === user.id
  );

  const isLeader = members.some(
    (m) =>
      m.userId === user.id &&
      m.role === 'leader'
  );

  const isOpen = group.status === 'open';

  const payment = group.payment;

  const ownShare = payment?.shares.find(
    (p) => p.userId === user.id
  );

  async function runAction(fn) {
    setError('');
    setBusy(true);

    try {
      const res = await fn();

      setGroup(res.group);
      setSpotInput(res.group.meetingSpot);

    } catch (err) {
      setError(err.message);

    } finally {
      setBusy(false);
    }
  }

  function finalizeFare(e) {
    e.preventDefault();

    const cents = Math.round(
      Number(fareInput) * 100
    );

    if (
      !Number.isSafeInteger(cents) ||
      cents <= 0 ||
      cents > 100000
    ) {
      setError('Enter a valid Uber fare.');
      return;
    }

    if (
      !window.confirm(
        'Finalize the Uber fare? The fare and group membership cannot be changed afterward.'
      )
    ) {
      return;
    }

    runAction(() =>
      api.setGroupFare(id, cents)
    );
  }

  const knownSpot = spots.find((x) => x.label.toLowerCase() === String(group.meetingSpot).trim().toLowerCase());
  const mapPlace = knownSpot ? { label: knownSpot.label, lat: knownSpot.lat, lng: knownSpot.lng } : { label: `${group.meetingSpot}, New Brunswick, NJ` };

  return (
    <section className="card">

      <Link to="/groups">
        ← Back to Uber Groups
      </Link>

      <h2>
        {group.meetingSpot} → {group.destination}
      </h2>

      {live && <p className="muted" role="status">{live}</p>}

      <PickupMap place={mapPlace} />

      <dl className="facts">

        <dt>Status</dt>
        <dd>{group.status.toUpperCase()}</dd>

        <dt>Riders</dt>
        <dd>
          {members.length} / {group.maxCapacity}
        </dd>

        <dt>Departure</dt>
        <dd>
          {new Date(
            group.departureTime ?? group.departsAt
          ).toLocaleString()}
        </dd>

      </dl>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div
        style={{
          margin: '1rem 0',
          display: 'flex',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >

        {!isMember && isOpen && (
          <button
            disabled={busy}
            onClick={() =>
              runAction(() =>
                api.joinGroup(group.id)
              )
            }
          >
            Join Group
          </button>
        )}

        {isMember &&
          !payment &&
          group.status !== 'cancelled' && (
            <button
              disabled={busy}
              onClick={() =>
                runAction(() =>
                  api.leaveGroup(group.id)
                )
              }
            >
              Leave Group
            </button>
        )}

        {isLeader && isOpen && (
          <button
            disabled={busy}
            onClick={() =>
              runAction(() =>
                api.lockGroup(group.id)
              )
            }
          >
            Lock Group (Ready to Book Uber)
          </button>
        )}

      </div>

      {isLeader && isOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();

            runAction(() =>
              api.updateGroupMeetingSpot(
                group.id,
                spotInput
              )
            );
          }}
          style={{
            marginBottom: '1.5rem',
          }}
        >

          <label>
            Update Meeting Spot

            <input
              type="text"
              value={spotInput}
              onChange={(e) =>
                setSpotInput(e.target.value)
              }
              required
            />
          </label>

          <button
            type="submit"
            disabled={busy}
          >
            Save Spot
          </button>

        </form>
      )}

      <section className="card">

        <h3>
          Riders ({members.length}/{group.maxCapacity})
        </h3>

        <ul>
          {members.map((m) => (
            <li key={m.userId}>
              {m.displayName ??
                m.email ??
                m.userId}

              {m.role === 'leader'
                ? ' (Leader)'
                : ''}
            </li>
          ))}
        </ul>

      </section>

      {isLeader &&
        group.status === 'locked' &&
        !payment && (
          <section className="card">

            <h3>Enter the Uber fare</h3>

            <p className="muted">
              Enter the actual total charged by Uber.
              RUThere will divide the fare evenly
              among all group members.
            </p>

            <form onSubmit={finalizeFare}>

              <label>
                Total Uber fare ($)

                <input
                  type="number"
                  min="0.01"
                  max="1000"
                  step="0.01"
                  required
                  placeholder="20.00"
                  value={fareInput}
                  onChange={(e) =>
                    setFareInput(e.target.value)
                  }
                />
              </label>

              <button
                type="submit"
                disabled={
                  busy || members.length < 2
                }
              >
                Finalize fare
              </button>

            </form>

          </section>
      )}

      {isMember &&
        !isLeader &&
        group.status === 'locked' &&
        !payment && (
          <section className="card">

            <h3>Waiting for the Uber fare</h3>

            <p className="muted">
              The group leader will enter the actual
              fare after booking the Uber.
            </p>

          </section>
      )}

      {isMember && payment && (
        <section className="card">

          <h2>Fare split & payments</h2>

          <dl className="facts">

            <dt>Total Uber fare</dt>
            <dd>{money(payment.fareCents)}</dd>

            <dt>Number of riders</dt>
            <dd>{payment.shares.length}</dd>

            {ownShare && (
              <>
                <dt>Your Uber share</dt>
                <dd>
                  {money(ownShare.shareCents)}
                </dd>

                <dt>RUThere service fee</dt>
                <dd>
                  {money(payment.serviceFeeCents)}
                </dd>

                <dt>Your total cost</dt>
                <dd>
                  <strong>
                    {money(
                      ownShare.shareCents +
                      payment.serviceFeeCents
                    )}
                  </strong>
                </dd>
              </>
            )}

          </dl>

          <hr />

          <h3>Group payment status</h3>

          {payment.shares.map((p) => {
            const member = members.find(
              (m) => m.userId === p.userId
            );

            const isYou =
              p.userId === user.id;

            const isBooker =
              p.userId === payment.bookerId;

            return (
              <div
                className="card"
                key={p.userId}
              >

                <h4>
                  {member?.displayName ??
                    (isYou ? 'You' : 'Rider')}

                  {isBooker
                    ? ' (Uber booker)'
                    : ''}

                  {isYou
                    ? ' — You'
                    : ''}
                </h4>

                <dl className="facts">

                  <dt>Uber share</dt>
                  <dd>
                    {money(p.shareCents)}
                  </dd>

                  <dt>Service fee</dt>
                  <dd>
                    {money(
                      payment.serviceFeeCents
                    )}
                  </dd>

                  <dt>Total cost</dt>
                  <dd>
                    <strong>
                      {money(
                        p.shareCents +
                        payment.serviceFeeCents
                      )}
                    </strong>
                  </dd>

                  <dt>Uber payment</dt>
                  <dd>
                    {isBooker
                      ? 'Booker paid Uber'
                      : p.status}
                  </dd>

                  <dt>Service fee status</dt>
                  <dd>{p.feeStatus}</dd>

                </dl>

                {isYou &&
                  !isBooker &&
                  p.status === 'unpaid' && (
                    <>

                      {group.fareLink ? (
                        <a
                          className="button"
                          href={group.fareLink}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Pay booker on Venmo
                        </a>
                      ) : (
                        <p>
                          Ask the booker for their
                          Venmo handle.
                        </p>
                      )}

                      <button
                        disabled={busy}
                        onClick={() =>
                          runAction(() =>
                            api.groupPayment(
                              id,
                              'paid'
                            )
                          )
                        }
                      >
                        I paid the booker
                      </button>

                    </>
                )}

                {isLeader &&
                  p.status === 'paid' && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        runAction(() =>
                          api.groupPayment(
                            id,
                            'received',
                            p.userId
                          )
                        )
                      }
                    >
                      Confirm received
                    </button>
                )}

                {isYou &&
                  p.feeStatus === 'unpaid' && (
                    <>

                      {group.feeLink ? (
                        <>
                          <a
                            className="button"
                            href={group.feeLink}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Pay RUThere on Venmo
                          </a>

                          <button
                            disabled={busy}
                            onClick={() =>
                              runAction(() =>
                                api.groupPayment(
                                  id,
                                  'fee'
                                )
                              )
                            }
                          >
                            I paid the service fee
                          </button>
                        </>
                      ) : (
                        <p className="muted">
                          Service fee collection
                          is not configured.
                        </p>
                      )}

                    </>
                )}

              </div>
            );
          })}

          <hr />

          <dl className="facts">

            <dt>Combined Uber fare</dt>
            <dd>
              {money(payment.fareCents)}
            </dd>

            <dt>Combined service fees</dt>
            <dd>
              {money(
                payment.serviceFeeCents *
                payment.shares.length
              )}
            </dd>

            <dt>Combined group cost</dt>
            <dd>
              <strong>
                {money(
                  payment.fareCents +
                  payment.serviceFeeCents *
                  payment.shares.length
                )}
              </strong>
            </dd>

          </dl>

          <p className="muted">
            Payments are manually reported.
            RUThere does not automatically verify
            Venmo transactions.
          </p>

        </section>
      )}

      {isMember && group.finishedAt && <p role="status"><strong>Ride finished.</strong></p>}
      {isLeader && !group.finishedAt && new Date(group.departureTime ?? group.departsAt) <= new Date() && (
        <button disabled={busy} onClick={() => runAction(() => api.finishGroup(id))}>Mark ride finished</button>
      )}

      {isMember && <GroupChat groupId={id} user={user} />}

      {isMember && <RatePeople contextType="group" contextId={id} />}

      {isMember && (
        <button
          disabled={busy}
          onClick={() =>
            runAction(async () => ({
              group: await api.group(id),
            }))
          }
        >
          Refresh group and payments
        </button>
      )}

    </section>
  );
}
