// Human-only actions on campaigns. These are called by HTTP routes, never by the LLM tools.
import { enqueueSendJob } from './enqueue.js';

export class ActionError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function findCampaign(db, brandId, campaignId) {
  const campaign = campaignId && db.prepare('SELECT * FROM campaigns WHERE id = ? AND brand_id = ?').get(campaignId, brandId);
  if (!campaign) throw new ActionError(404, 'Campaign not found');
  return campaign;
}

// draft -> approved AND job inserted, in ONE transaction: both happen or neither does.
// `enqueue` is a parameter only so tests can inject a failure.
export function approveCampaign(db, auth, campaignId, { enqueue = enqueueSendJob } = {}) {
  findCampaign(db, auth.brandId, campaignId);

  db.transaction(() => {
    const changed = db.prepare(
      `UPDATE campaigns
       SET status = 'approved', approved_by_admin_id = ?, approved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE id = ? AND brand_id = ? AND status = 'draft'`
    ).run(auth.adminId, campaignId, auth.brandId).changes;
    if (changed !== 1) throw new ActionError(409, 'Only a draft campaign can be approved');

    const recipients = db.prepare('SELECT COUNT(*) AS n FROM campaign_recipients WHERE campaign_id = ?').get(campaignId).n;
    if (recipients === 0) throw new ActionError(409, 'Campaign has no recipients');

    enqueue(db, { brandId: auth.brandId, campaignId });
  })();
}

// Failed job on an approved campaign -> back to pending with a fresh attempt budget.
export function retryFailedJob(db, auth, campaignId) {
  const campaign = findCampaign(db, auth.brandId, campaignId);
  if (campaign.status !== 'approved') throw new ActionError(409, 'Only an approved campaign can be retried');

  const changed = db.prepare(
    `UPDATE jobs
     SET status = 'pending', attempts = 0, last_error = NULL, locked_at = NULL,
         run_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE id = (
       SELECT id FROM jobs
       WHERE brand_id = ? AND type = 'send_campaign' AND json_extract(payload_json, '$.campaignId') = ?
       ORDER BY id DESC LIMIT 1
     ) AND status = 'failed'`
  ).run(auth.brandId, campaignId).changes;
  if (changed !== 1) throw new ActionError(409, 'No failed job to retry');
}
