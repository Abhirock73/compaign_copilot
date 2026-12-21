import express from 'express';
import cors from 'cors';
import { requireAuth } from './middleware/auth.js';
import { authRoutes } from './routes/auth.js';
import { campaignRoutes } from './routes/campaigns.js';
import { chatRoutes } from './routes/chat.js';
import { eventRoutes, participantRoutes, toolLogRoutes } from './routes/readRoutes.js';

// Builds the Express app from injected dependencies, so tests can pass an in-memory db.
// `provider` is the LLM adapter (or a mock in tests); null means chat answers 503.
export function createApp({ db, config, provider = null }) {
  const app = express();
  const ctx = { db, config, provider };
  const auth = requireAuth(config.jwtSecret);

  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '50kb' }));

  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/chat', auth, chatRoutes(ctx));
  app.use('/api/campaigns', auth, campaignRoutes(ctx));
  app.use('/api/events', auth, eventRoutes(ctx));
  app.use('/api/participants', auth, participantRoutes(ctx));
  app.use('/api/tool-logs', auth, toolLogRoutes(ctx));

  // Generic error handler: never echo bodies, stacks or error details to the client.
  app.use((err, req, res, next) => {
    res.status(err.status === 400 ? 400 : 500).json({ error: err.status === 400 ? 'Bad request' : 'Internal server error' });
  });

  return app;
}
