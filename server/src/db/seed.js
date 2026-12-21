// Idempotent demo seed. Safe to re-run: it only inserts what is missing.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb } from './connection.js';
import { migrate } from './migrate.js';
import { hashPassword } from '../password.js';

const FIRST = ['Ava', 'Noah', 'Mia', 'Liam', 'Zoe', 'Ethan', 'Isla', 'Leo', 'Nora', 'Owen', 'Ruby', 'Finn',
  'Cleo', 'Jude', 'Tara', 'Milo', 'Iris', 'Sami', 'Dara', 'Kai', 'Lena', 'Omar', 'Pia', 'Reza'];
const LAST = ['Archer', 'Bellamy', 'Castillo', 'Dunmore', 'Easton', 'Fairweather', 'Gallo', 'Hartwell',
  'Ivers', 'Jansen', 'Kowal', 'Lindqvist', 'Marlowe', 'Nakamura', 'Okafor', 'Pellegrino'];
const NOTES = ['Prefers morning sessions', 'Asked about group pricing', 'Referred by a friend',
  'Interested in the advanced track', 'Joined from the newsletter', null, 'Needs captions on videos',
  'Long-time customer', null, 'First time attending'];

const BRANDS = [
  { name: 'Bloom & Co (Demo)', slug: 'bloom', admin: { name: 'Bea Bloom', email: 'admin@bloom.example.com' }, participants: 24,
    event: 'Spring Skincare Basics Webinar',
    campaign: { name: 'Webinar recap', subject: 'Thanks for joining our skincare webinar', message: 'Hi! Here is the recording and slides from the webinar.' } },
  { name: 'Zephyr Outdoors (Demo)', slug: 'zephyr', admin: { name: 'Zed Zephyr', email: 'admin@zephyr.example.com' }, participants: 22,
    event: 'Trail Running 101 Webinar',
    campaign: { name: 'Webinar recap', subject: 'Your trail running webinar recording', message: 'Hi! Here is the recording and our gear checklist.' } },
];

// Audience mix by index: 0-2 attended/no review, 3-4 attended/reviewed, 5 no-show.
function kind(i) {
  const k = i % 6;
  return k <= 2 ? 'attended' : k <= 4 ? 'reviewed' : 'noshow';
}

export function seed(db, { adminPassword }) {
  if (!adminPassword) throw new Error('DEMO_ADMIN_PASSWORD is not set. Add it to .env before seeding.');
  migrate(db);

  const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const run = db.transaction(() => {
    for (const b of BRANDS) {
      db.prepare('INSERT OR IGNORE INTO brands (name) VALUES (?)').run(b.name);
      const brandId = db.prepare('SELECT id FROM brands WHERE name = ?').get(b.name).id;

      // Admin (password only hashed/written if the admin does not exist yet)
      db.prepare('INSERT OR IGNORE INTO admins (brand_id, name, email, password_hash) VALUES (?, ?, ?, ?)')
        .run(brandId, b.admin.name, b.admin.email, hashPassword(adminPassword));
      const adminId = db.prepare('SELECT id FROM admins WHERE email = ?').get(b.admin.email).id;

      // Webinar from last week: create once, keep its date fresh on re-runs
      let event = db.prepare('SELECT id FROM events WHERE brand_id = ? AND title = ?').get(brandId, b.event);
      if (event) db.prepare('UPDATE events SET date = ? WHERE id = ?').run(lastWeek, event.id);
      else event = { id: db.prepare('INSERT INTO events (brand_id, title, date) VALUES (?, ?, ?)').run(brandId, b.event, lastWeek).lastInsertRowid };

      // Participants, attendance, reviews
      for (let i = 0; i < b.participants; i++) {
        const name = `${FIRST[(i + b.slug.length) % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`;
        const email = `${b.slug}.guest${String(i + 1).padStart(2, '0')}@example.com`;
        db.prepare('INSERT OR IGNORE INTO participants (brand_id, name, email, notes) VALUES (?, ?, ?, ?)')
          .run(brandId, name, email, NOTES[i % NOTES.length]);
        const pid = db.prepare('SELECT id FROM participants WHERE brand_id = ? AND email = ?').get(brandId, email).id;

        const k = kind(i);
        db.prepare('INSERT OR IGNORE INTO attendance (participant_id, event_id, attended) VALUES (?, ?, ?)')
          .run(pid, event.id, k === 'noshow' ? 0 : 1);
        if (k === 'reviewed') {
          db.prepare('INSERT OR IGNORE INTO reviews (participant_id, event_id, date) VALUES (?, ?, ?)')
            .run(pid, event.id, lastWeek);
        }
      }

      // One already-sent campaign, delivered to everyone who attended
      let camp = db.prepare('SELECT id FROM campaigns WHERE brand_id = ? AND name = ?').get(brandId, b.campaign.name);
      if (!camp) {
        camp = { id: db.prepare(
          `INSERT INTO campaigns (brand_id, event_id, name, subject, message, status, created_by_admin_id,
             approved_by_admin_id, approved_at, sent_at)
           VALUES (?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?)`
        ).run(brandId, event.id, b.campaign.name, b.campaign.subject, b.campaign.message,
          adminId, adminId, lastWeek, lastWeek).lastInsertRowid };
      }
      const attendees = db.prepare(
        'SELECT participant_id FROM attendance WHERE event_id = ? AND attended = 1'
      ).all(event.id);
      for (const { participant_id } of attendees) {
        db.prepare('INSERT OR IGNORE INTO campaign_recipients (campaign_id, participant_id) VALUES (?, ?)')
          .run(camp.id, participant_id);
        db.prepare(`INSERT OR IGNORE INTO delivery_logs (brand_id, campaign_id, participant_id, status, sent_at)
                    VALUES (?, ?, ?, 'sent', ?)`).run(brandId, camp.id, participant_id, lastWeek);
      }
    }
  });
  run();
}

// Run directly: `npm run seed`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const db = getDb();
    seed(db, { adminPassword: process.env.DEMO_ADMIN_PASSWORD });
    const n = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
    console.log(`Seed complete: ${n('brands')} brands, ${n('admins')} admins, ${n('participants')} participants, ` +
      `${n('events')} events, ${n('campaigns')} campaigns, ${n('delivery_logs')} delivery logs.`);
  } catch (err) {
    console.error('Seed failed:', err.message);
    process.exit(1);
  }
}
