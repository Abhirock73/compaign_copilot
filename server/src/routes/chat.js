import { Router } from 'express';
import { runAgent } from '../agent/runner.js';

// Accept only plain-text user/assistant turns from the client (no roles like 'tool' or 'system').
function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
}

export function chatRoutes({ db, provider }) {
  const router = Router();

  router.post('/', async (req, res) => {
    const { message, history } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim() || message.length > 1000) {
      return res.status(400).json({ error: 'message must be 1-1000 characters' });
    }
    if (!provider) return res.status(503).json({ error: 'AI provider is not configured' });

    try {
      // req.auth (from the JWT) is the only identity the agent and tools ever see.
      const out = await runAgent({
        db, auth: req.auth, provider, userMessage: message.trim(), history: cleanHistory(history),
      });
      res.json(out);
    } catch {
      // Do not log or return error details: they may contain the prompt.
      res.status(502).json({ error: 'The AI provider failed. Please try again.' });
    }
  });

  return router;
}
