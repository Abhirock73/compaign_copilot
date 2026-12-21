import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import CampaignCard from './CampaignCard.jsx';

export default function Chat({ campaigns, onAct, onChanged }) {
  const [messages, setMessages] = useState([]); // { role, content, draftIds? }
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const bottom = useRef(null);

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  async function send(e) {
    e.preventDefault();
    const message = text.trim();
    if (!message || busy) return;
    const history = messages.map(({ role, content }) => ({ role, content }));
    setMessages((m) => [...m, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    try {
      const out = await api('/chat', { method: 'POST', body: { message, history } });
      setMessages((m) => [...m, { role: 'assistant', content: out.reply, draftIds: out.draftCampaignIds }]);
      onChanged();
    } catch (err) {
      setMessages((m) => [...m, { role: 'assistant', content: `Error: ${err.message}`, isError: true }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel chat">
      <div className="messages">
        {!messages.length && (
          <p className="empty">
            Try: "Invite everyone who attended last week's webinar but hasn't left a review."
          </p>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}${m.isError ? ' error' : ''}`}>
            <div>{m.content}</div>
            {m.draftIds?.map((id) => {
              const c = campaigns.find((x) => x.id === id);
              return c && <CampaignCard key={id} campaign={c} onAct={onAct} />;
            })}
          </div>
        ))}
        {busy && <div className="msg assistant">Thinking…</div>}
        <div ref={bottom} />
      </div>
      <form className="composer" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask Campaign Copilot…" maxLength={1000} />
        <button type="submit" disabled={busy}>Send</button>
      </form>
    </section>
  );
}
