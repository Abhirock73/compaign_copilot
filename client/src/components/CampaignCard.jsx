import { useState } from 'react';
import { api } from '../api.js';

// displayStatus comes from the server (derived from campaigns.status + latest job).
const STATUS_CLASS = { Draft: 'draft', Approved: 'queued', Queued: 'queued', Sending: 'sending', Sent: 'sent', Failed: 'failed' };

export default function CampaignCard({ campaign: c, onAct }) {
  const [recipients, setRecipients] = useState(null);

  async function toggleDetails() {
    if (recipients) return setRecipients(null);
    setRecipients((await api(`/campaigns/${c.id}`)).recipients);
  }

  return (
    <div className="card">
      <div className="card-head">
        <strong>{c.name}</strong>
        <span className={`badge ${STATUS_CLASS[c.displayStatus]}`}>{c.displayStatus}</span>
      </div>
      <div className="subject">{c.subject}</div>
      <div className="meta">
        {c.recipientCount} recipients · {c.deliveredCount} delivered
        {c.job && c.displayStatus === 'Failed' && ` · failed after ${c.job.attempts} attempts`}
      </div>
      <div className="actions">
        {c.status === 'draft' && <button onClick={() => onAct(c.id, 'approve')}>Approve</button>}
        {c.displayStatus === 'Failed' && <button onClick={() => onAct(c.id, 'retry')}>Retry</button>}
        <button className="link" onClick={toggleDetails}>{recipients ? 'Hide recipients' : 'Recipients'}</button>
      </div>
      {recipients && <div className="recipients">{recipients.map((r) => r.name).join(', ')}</div>}
    </div>
  );
}
