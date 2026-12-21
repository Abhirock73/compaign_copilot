import CampaignCard from './CampaignCard.jsx';

export default function Campaigns({ campaigns, onAct }) {
  if (!campaigns.length) return <p className="empty">No campaigns yet.</p>;
  return (
    <div className="list">
      {campaigns.map((c) => <CampaignCard key={c.id} campaign={c} onAct={onAct} />)}
    </div>
  );
}
