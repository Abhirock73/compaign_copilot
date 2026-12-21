// Loads the repo-root .env and validates it. No default secrets or passwords.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
dotenv.config({ path: path.join(rootDir, '.env') });

// Returns env var or throws a clear error (the error names the variable, never its value).
export function requireEnv(name) {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable ${name}. Copy .env.example to .env and set it.`);
  }
  return value;
}

// Resolve DATABASE_URL relative to the repo root; ':memory:' passes through (used by tests).
export function getDatabasePath() {
  const url = requireEnv('DATABASE_URL');
  return url === ':memory:' ? url : path.resolve(rootDir, url);
}

// Full config for the API server / worker. Fails fast if anything is missing.
export function loadConfig() {
  return {
    port: Number(process.env.PORT) || 3001,
    databasePath: getDatabasePath(),
    jwtSecret: requireEnv('JWT_SECRET'),
    clientOrigin: requireEnv('CLIENT_ORIGIN'),
    llm: {
      provider: process.env.LLM_PROVIDER || '',
      apiKey: process.env.LLM_API_KEY || '',
      model: process.env.LLM_MODEL || '',
      baseUrl: process.env.LLM_BASE_URL || '', // only for LLM_PROVIDER=openai-compatible
    },
  };
}
