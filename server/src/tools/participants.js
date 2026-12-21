import { ToolError } from './errors.js';

// Shared by the searchParticipants tool, createCampaignDraft and the read route.
// brandId always comes from the verified JWT, never from user/LLM input.
export function findParticipants(db, brandId, { eventId, attended, hasReview, search } = {}) {
  if ((attended !== undefined || hasReview !== undefined) && eventId === undefined) {
    throw new ToolError('eventId is required when filtering by attended or hasReview');
  }
  const params = [];
  let sql = 'SELECT p.id, p.name FROM participants p';

  if (eventId !== undefined) {
    // The event must belong to this brand.
    const event = db.prepare('SELECT id FROM events WHERE id = ? AND brand_id = ?').get(eventId, brandId);
    if (!event) throw new ToolError('Event not found');
    sql += ' LEFT JOIN attendance a ON a.participant_id = p.id AND a.event_id = ?';
    sql += ' LEFT JOIN reviews r ON r.participant_id = p.id AND r.event_id = ?';
    params.push(eventId, eventId);
  }
  sql += ' WHERE p.brand_id = ?';
  params.push(brandId);

  if (attended !== undefined) {
    sql += ' AND COALESCE(a.attended, 0) = ?';
    params.push(attended ? 1 : 0);
  }
  if (hasReview !== undefined) sql += hasReview ? ' AND r.id IS NOT NULL' : ' AND r.id IS NULL';
  if (search) {
    sql += ' AND p.name LIKE ?';
    params.push(`%${search}%`);
  }
  return db.prepare(sql + ' ORDER BY p.id').all(...params);
}
