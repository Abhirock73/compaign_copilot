// SQLite-backed job queue logic (no Redis). Used by worker.js and by tests.
const STALE_LOCK_MS = 5 * 60 * 1000;
const BACKOFF_BASE_MS = 30 * 1000;

// SIMULATED send: a row in delivery_logs is the "email". UNIQUE(campaign_id, participant_id) +
// INSERT OR IGNORE means running this twice for the same person can never double-send.
// A real provider call would go here, before the insert.
export function simulateDelivery(db, { brandId, campaignId, participantId }) {
  db.prepare(
    `INSERT OR IGNORE INTO delivery_logs (brand_id, campaign_id, participant_id, status) VALUES (?, ?, ?, 'sent')`
  ).run(brandId, campaignId, participantId);
}

// A worker that crashed leaves its job 'processing'. Put such jobs back (or fail them if out of attempts).
export function recoverStaleJobs(db, now = new Date()) {
  const cutoff = new Date(now.getTime() - STALE_LOCK_MS).toISOString();
  const iso = now.toISOString();
  db.prepare(
    `UPDATE jobs SET status = CASE WHEN attempts < max_attempts THEN 'pending' ELSE 'failed' END,
       last_error = 'WORKER_CRASHED', locked_at = NULL, updated_at = ?
     WHERE status = 'processing' AND locked_at <= ?`
  ).run(iso, cutoff);
}

// Atomically claim one due job: only 'pending', attempts < max_attempts, run_at <= now.
export function claimNextJob(db, now = new Date()) {
  const iso = now.toISOString();
  return db.transaction(() => {
    const job = db.prepare(
      `SELECT * FROM jobs WHERE status = 'pending' AND attempts < max_attempts AND run_at <= ?
       ORDER BY run_at, id LIMIT 1`
    ).get(iso);
    if (!job) return null;
    const changed = db.prepare(
      `UPDATE jobs SET status = 'processing', attempts = attempts + 1, locked_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending'`
    ).run(iso, iso, job.id).changes;
    return changed === 1 ? { ...job, attempts: job.attempts + 1 } : null;
  })();
}

class JobFailure extends Error {
  constructor(code) {
    super(code);
    this.code = code; // safe, fixed codes only: never PII
  }
}

function processSendJob(db, job, deliver) {
  const { campaignId } = JSON.parse(job.payload_json);
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ? AND brand_id = ?').get(campaignId, job.brand_id);
  if (!campaign) throw new JobFailure('CAMPAIGN_NOT_FOUND');
  if (campaign.status === 'sent') return; // already done: nothing to do
  if (campaign.status !== 'approved') throw new JobFailure('CAMPAIGN_NOT_APPROVED');

  const recipients = db.prepare(
    `SELECT participant_id FROM campaign_recipients WHERE campaign_id = ? ORDER BY participant_id`
  ).all(campaignId);

  // Each recipient is its own write, so progress survives a crash and a retry just skips what exists.
  for (const { participant_id } of recipients) {
    deliver(db, { brandId: job.brand_id, campaignId, participantId: participant_id });
  }

  // Mark 'sent' only once EVERY recipient has a delivery row.
  db.transaction(() => {
    const missing = db.prepare(
      `SELECT COUNT(*) AS n FROM campaign_recipients cr
       WHERE cr.campaign_id = ? AND NOT EXISTS (
         SELECT 1 FROM delivery_logs d WHERE d.campaign_id = cr.campaign_id AND d.participant_id = cr.participant_id)`
    ).get(campaignId).n;
    if (missing > 0) throw new JobFailure('INCOMPLETE_DELIVERY');
    db.prepare(
      `UPDATE campaigns SET status = 'sent', sent_at = ? WHERE id = ? AND brand_id = ? AND status = 'approved'`
    ).run(new Date().toISOString(), campaignId, job.brand_id);
  })();
}

// Claims and runs one job. Returns null if nothing is due, else { jobId, outcome }.
export function runWorkerOnce(db, { deliver = simulateDelivery, now = new Date() } = {}) {
  const job = claimNextJob(db, now);
  if (!job) return null;
  const iso = now.toISOString();

  try {
    if (job.type !== 'send_campaign') throw new JobFailure('UNKNOWN_JOB_TYPE');
    processSendJob(db, job, deliver);
    db.prepare(`UPDATE jobs SET status = 'completed', last_error = NULL, locked_at = NULL, updated_at = ? WHERE id = ?`)
      .run(iso, job.id);
    return { jobId: job.id, outcome: 'completed' };
  } catch (err) {
    const code = err instanceof JobFailure ? err.code : 'SEND_FAILED'; // never store err.message
    if (job.attempts < job.max_attempts) {
      const retryAt = new Date(now.getTime() + BACKOFF_BASE_MS * 2 ** (job.attempts - 1)).toISOString();
      db.prepare(`UPDATE jobs SET status = 'pending', last_error = ?, run_at = ?, locked_at = NULL, updated_at = ? WHERE id = ?`)
        .run(code, retryAt, iso, job.id);
      return { jobId: job.id, outcome: 'retry_scheduled' };
    }
    db.prepare(`UPDATE jobs SET status = 'failed', last_error = ?, locked_at = NULL, updated_at = ? WHERE id = ?`)
      .run(code, iso, job.id);
    return { jobId: job.id, outcome: 'failed' };
  }
}
