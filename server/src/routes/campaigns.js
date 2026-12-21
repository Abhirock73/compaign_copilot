import { Router } from 'express';
import { parseId } from './helpers.js';
import { approveCampaign, retryFailedJob, ActionError } from '../queue/campaignActions.js';

// UI label derived from campaigns.status + the latest job (campaigns.status itself stays draft/approved/sent).
function displayStatus(campaign, job) {
  if (campaign.status === 'draft') return 'Draft';
  if (campaign.status === 'sent') return 'Sent';
  if (!job) return 'Approved';
  return { pending: 'Queued', processing: 'Sending', failed: 'Failed', completed: 'Sending' }[job.status];
}

export function campaignRoutes({ db }) {
  const router = Router();

  const latestJob = (brandId, campaignId) => db.prepare(
    `SELECT id, status, attempts, max_attempts FROM jobs
     WHERE brand_id = ? AND type = 'send_campaign' AND json_extract(payload_json, '$.campaignId') = ?
     ORDER BY id DESC LIMIT 1`
  ).get(brandId, campaignId);

  const withExtras = (brandId, c) => {
    const job = latestJob(brandId, c.id);
    return {
      ...c,
      recipientCount: db.prepare('SELECT COUNT(*) AS n FROM campaign_recipients WHERE campaign_id = ?').get(c.id).n,
      deliveredCount: db.prepare('SELECT COUNT(DISTINCT participant_id) AS n FROM delivery_logs WHERE campaign_id = ? AND brand_id = ?').get(c.id, brandId).n,
      job: job ?? null,
      displayStatus: displayStatus(c, job),
    };
  };

  router.get('/', (req, res) => {
    const rows = db.prepare('SELECT * FROM campaigns WHERE brand_id = ? ORDER BY id DESC').all(req.auth.brandId);
    res.json(rows.map((c) => withExtras(req.auth.brandId, c)));
  });

  router.get('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const campaign = id && db.prepare('SELECT * FROM campaigns WHERE id = ? AND brand_id = ?').get(id, req.auth.brandId);
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
    const recipients = db.prepare(
      `SELECT p.id, p.name FROM campaign_recipients cr JOIN participants p ON p.id = cr.participant_id
       WHERE cr.campaign_id = ? AND p.brand_id = ? ORDER BY p.id`
    ).all(id, req.auth.brandId);
    res.json({ ...withExtras(req.auth.brandId, campaign), recipients });
  });

  // Human-only actions (the LLM has no tool for these).
  const action = (fn) => (req, res) => {
    const id = parseId(req.params.id);
    try {
      fn(db, req.auth, id);
    } catch (err) {
      if (err instanceof ActionError) return res.status(err.status).json({ error: err.message });
      throw err;
    }
    res.json(withExtras(req.auth.brandId, db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id)));
  };
  router.post('/:id/approve', action(approveCampaign));
  router.post('/:id/retry', action(retryFailedJob));

  return router;
}
