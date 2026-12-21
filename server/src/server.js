import { loadConfig } from './config.js';
import { getDb } from './db/connection.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';
import { createProvider } from './agent/llmProvider.js';

try {
  const config = loadConfig(); // fails fast if JWT_SECRET etc. are missing
  const db = getDb();
  migrate(db);
  // Chat is optional: without LLM settings the API still runs and /api/chat answers 503.
  const provider = config.llm.provider ? createProvider(config.llm) : null;
  if (!provider) console.warn('LLM_PROVIDER not set: chat is disabled.');
  createApp({ db, config, provider }).listen(config.port, () => console.log(`API listening on port ${config.port}`));
} catch (err) {
  console.error('Startup failed:', err.message);
  process.exit(1);
}
