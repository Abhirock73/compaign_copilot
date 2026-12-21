// Standalone worker: `npm run worker`. Polls the jobs table; no Redis needed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from '../db/connection.js';
import { migrate } from '../db/migrate.js';
import { recoverStaleJobs, runWorkerOnce } from './jobs.js';

const POLL_MS = 2000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const db = getDb();
    migrate(db);
    console.log('Worker started. Press Ctrl+C to stop.');
    let running = true;
    process.on('SIGINT', () => { running = false; });

    while (running) {
      recoverStaleJobs(db);
      const result = runWorkerOnce(db);
      if (result) console.log(`Job ${result.jobId}: ${result.outcome}`); // ids only, no PII
      else await sleep(POLL_MS);
    }
  } catch (err) {
    console.error('Worker crashed:', err.message);
    process.exit(1);
  }
}
