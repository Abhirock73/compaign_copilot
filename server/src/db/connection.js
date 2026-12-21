import Database from 'better-sqlite3';
import { getDatabasePath } from '../config.js';

// Opens a SQLite database with the pragmas this app relies on.
// Tests call openDb(':memory:'); the app calls getDb().
export function openDb(filename) {
  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL'); // silently stays "memory" for :memory:
  db.pragma('busy_timeout = 5000');
  return db;
}

let shared = null;

export function getDb() {
  if (!shared) shared = openDb(getDatabasePath());
  return shared;
}
