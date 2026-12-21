// Read-only routes: events, participants, tool-call audit log. All scoped to req.auth.brandId.
import { Router } from 'express';
import { parseId, parseBool } from './helpers.js';
import { findParticipants } from '../tools/participants.js';
import { ToolError } from '../tools/errors.js';

export function eventRoutes({ db }) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(db.prepare('SELECT id, title, date FROM events WHERE brand_id = ? ORDER BY date DESC').all(req.auth.brandId));
  });

  router.get('/:id', (req, res) => {
    const id = parseId(req.params.id);
    const event = id && db.prepare('SELECT id, title, date FROM events WHERE id = ? AND brand_id = ?').get(id, req.auth.brandId);
    if (!event) return res.status(404).json({ error: 'Event not found' });
    res.json(event);
  });

  return router;
}

export function participantRoutes({ db }) {
  const router = Router();

  router.get('/', (req, res) => {
    const { eventId, search } = req.query;
    try {
      const rows = findParticipants(db, req.auth.brandId, {
        eventId: eventId === undefined ? undefined : parseId(eventId) ?? NaN,
        attended: parseBool(req.query.attended),
        hasReview: parseBool(req.query.hasReview),
        search: typeof search === 'string' && search ? search : undefined,
      });
      res.json(rows);
    } catch (err) {
      if (err instanceof ToolError) return res.status(404).json({ error: err.message });
      throw err;
    }
  });

  return router;
}

export function toolLogRoutes({ db }) {
  const router = Router();

  router.get('/', (req, res) => {
    const rows = db.prepare(
      `SELECT id, admin_id, user_message, tool_name, sanitized_input_json, result_summary_json, status, created_at
       FROM tool_call_logs WHERE brand_id = ? ORDER BY id DESC LIMIT 50`
    ).all(req.auth.brandId);
    res.json(rows);
  });

  return router;
}
