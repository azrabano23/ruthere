import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { onEvent } from '../lib/realtime.js';

const MAX_LENGTH = 500;

/** Group chat for the members of one Shared Uber group. New messages arrive live. */
export default function GroupChat({ groupId, user }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  const addMessage = (m) => setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));

  useEffect(() => {
    let active = true;
    const load = () => api.groupMessages(groupId).then((list) => { if (active) setMessages(list); }).catch((e) => { if (active) setError(e.message); });
    load();
    const stop = onEvent((e) => {
      if (e.channel === 'group' && e.type === 'group_message' && String(e.groupId) === String(groupId)) addMessage(e.message);
      if (e.channel === 'reconnected') load();
    });
    return () => { active = false; stop(); };
  }, [groupId]);

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [messages.length]);

  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      addMessage(await api.sendGroupMessage(groupId, body));
      setText('');
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card" aria-labelledby="group-chat-title">
      <h3 id="group-chat-title">Group chat</h3>
      <div className="chat-log" role="log" aria-live="polite">
        {messages.length === 0 && <p className="muted">No messages yet. Say hi and confirm the meeting spot.</p>}
        {messages.map((m) => (
          <p key={m.id} className={m.userId === user.id ? 'chat-msg mine' : 'chat-msg'}>
            <strong>{m.userId === user.id ? 'You' : m.displayName || 'A Rutgers student'}</strong>
            {' '}<span className="muted">{new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
            <br />{m.text}
          </p>
        ))}
        <span ref={endRef} />
      </div>
      <form onSubmit={send} className="chat-form">
        <label>Message
          <input value={text} maxLength={MAX_LENGTH} onChange={(e) => setText(e.target.value)} placeholder="Write to your group" />
        </label>
        <button disabled={sending || !text.trim()}>{sending ? 'Sending…' : 'Send'}</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
