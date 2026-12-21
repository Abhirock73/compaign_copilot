// Shared test setup: in-memory SQLite, seeded demo data, real Express app, NO network and NO API key.
import request from 'supertest';
import { openDb } from '../src/db/connection.js';
import { seed } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

export const PASSWORD = 'test-only-password';
const config = { jwtSecret: 'test-only-secret', clientOrigin: 'http://localhost:5173' };

export async function setup() {
  const db = openDb(':memory:');
  seed(db, { adminPassword: PASSWORD });

  const login = async (email) => {
    const res = await request(createApp({ db, config })).post('/api/auth/login').send({ email, password: PASSWORD });
    const admin = db.prepare('SELECT id, brand_id FROM admins WHERE email = ?').get(email);
    return { token: res.body.token, adminId: admin.id, brandId: admin.brand_id };
  };
  const A = await login('admin@bloom.example.com');
  const B = await login('admin@zephyr.example.com');

  const eventOf = (brandId) => db.prepare('SELECT id FROM events WHERE brand_id = ?').get(brandId).id;
  const appWith = (provider = null) => createApp({ db, config, provider });
  // Context object accepted by executeTool()
  const ctx = (who, userMessage = 'test message') => ({ db, auth: { brandId: who.brandId, adminId: who.adminId }, userMessage });
  const one = (sql, ...params) => db.prepare(sql).get(...params);

  return { db, A, B, eventA: eventOf(A.brandId), eventB: eventOf(B.brandId), appWith, ctx, one };
}

export const authed = (app, method, url, who) => request(app)[method](url).set('Authorization', `Bearer ${who.token}`);

export const draftArgs = (eventId, filter) => ({
  eventId, ...filter, name: 'Test campaign', subject: 'Hello', message: 'Hi there',
});
