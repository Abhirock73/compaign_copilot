// Enqueue helper. Plain statements only, so it can run inside a db.transaction().
// Never creates a second job while one is pending/processing/failed for the same campaign.
export function enqueueSendJob(db, { brandId, campaignId }) {
  const existing = db.prepare(
    `SELECT id, status FROM jobs
     WHERE brand_id = ? AND type = 'send_campaign'
       AND json_extract(payload_json, '$.campaignId') = ?
       AND status IN ('pending', 'processing', 'failed')
     ORDER BY id DESC LIMIT 1`
  ).get(brandId, campaignId);
  if (existing) return { jobId: existing.id, status: existing.status, created: false };

  const info = db.prepare(
    `INSERT INTO jobs (brand_id, type, payload_json) VALUES (?, 'send_campaign', ?)`
  ).run(brandId, JSON.stringify({ campaignId }));
  return { jobId: Number(info.lastInsertRowid), status: 'pending', created: true };
}
