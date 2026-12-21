import { loadConfig } from './config.js';
import { getDb } from './db/connection.js';
import { migrate } from './db/migrate.js';
import { createApp } from './app.js';

try {
  const config = loadConfig(); // fails fast if JWT_SECRET etc. are missing
  const db = getDb();
  migrate(db);
  createApp({ db, config }).listen(config.port, () => console.log(`API listening on port ${config.port}`));
} catch (err) {
  console.error('Startup failed:', err.message);
  process.exit(1);
}
