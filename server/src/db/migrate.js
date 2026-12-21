import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from './connection.js';

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

// Applies schema.sql. Every statement uses IF NOT EXISTS, so re-running is safe.
export function migrate(db) {
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
}

// Run directly: `npm run migrate`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    migrate(getDb());
    console.log('Migration complete.');
  } catch (err) {
    console.error('Migration failed:', err.message);
    process.exit(1);
  }
}
