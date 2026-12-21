import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, authed, draftArgs } from './helpers.js';
import { executeTool } from '../src/tools/index.js';
import { approveCampaign } from '../src/queue/campaignActions.js';
import { runWorkerOnce, simulateDelivery } from '../src/queue/jobs.js';
import { createScriptedProvider } from '../src/agent/mockProvider.js';

// Independent SQL (different from the app's join) to compute the expected audience.
const expectedIds = (db, eventId, { reviewed }) => db.prepare(
  `SELECT p.id FROM participants p
   WHERE EXISTS (SELECT 1 FROM attendance a WHERE a.participant_id = p.id AND a.event_id = ? AND a.attended = 1)
     AND ${reviewed ? '' : 'NOT'} EXISTS (SELECT 1 FROM reviews r WHERE r.participant_id = p.id AND r.event_id = ?)
   ORDER BY p.id`
).all(eventId, eventId).map((r) => r.id);

const recipientIds = (db, campaignId) =>
  db.prepare('SELECT participant_id FROM campaign_recipients WHERE campaign_id = ? ORDER BY participant_id').all(campaignId).map((r) => r.participant_id);

// Creates a draft for Brand A (attended, no review) through the real tool.
function makeDraft(t, who = t.A, eventId = t.eventA) {
  const out = executeTool(t.ctx(who), 'createCampaignDraft', draftArgs(eventId, { attended: true, hasReview: false }));
  assert.equal(out.status, 'success');
  return out.result.campaignId;
}

test('1. brand isolation: Brand A cannot see or touch Brand B data', async () => {
  const t = await setup();
  const app = t.appWith();
  const campaignB = t.one('SELECT id FROM campaigns WHERE brand_id = ?', t.B.brandId).id;
  const draftB = makeDraft(t, t.B, t.eventB);

  assert.equal((await authed(app, 'get', `/api/campaigns/${campaignB}`, t.A)).status, 404);
  assert.equal((await authed(app, 'get', `/api/events/${t.eventB}`, t.A)).status, 404);
  assert.equal((await authed(app, 'get', `/api/participants?eventId=${t.eventB}`, t.A)).status, 404);
  assert.equal((await authed(app, 'post', `/api/campaigns/${draftB}/approve`, t.A)).status, 404);
  assert.equal((await authed(app, 'post', `/api/campaigns/${draftB}/retry`, t.A)).status, 404);
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', draftB).status, 'draft'); // untouched

  // Lists contain only Brand A rows
  const list = (await authed(app, 'get', '/api/campaigns', t.A)).body;
  assert.ok(list.every((c) => c.brand_id === t.A.brandId));
  const people = (await authed(app, 'get', '/api/participants', t.A)).body;
  assert.equal(people.length, t.one('SELECT COUNT(*) AS n FROM participants WHERE brand_id = ?', t.A.brandId).n);

  // Tools: another brand's event/campaign look like they do not exist, and a model-supplied brandId is ignored
  assert.equal(executeTool(t.ctx(t.A), 'searchParticipants', { eventId: t.eventB, attended: true }).status, 'error');
  assert.equal(executeTool(t.ctx(t.A), 'createCampaignDraft', draftArgs(t.eventB, { attended: true })).status, 'error');
  assert.equal(executeTool(t.ctx(t.A), 'getCampaignStats', { campaignId: campaignB }).status, 'error');
  const events = executeTool(t.ctx(t.A), 'listEvents', { brandId: t.B.brandId }).result.events;
  assert.deepEqual(events.map((e) => e.id), [t.eventA]);

  // Audit logs are brand-scoped too
  const logsB = (await authed(app, 'get', '/api/tool-logs', t.B)).body;
  assert.ok(logsB.every((l) => l.admin_id === t.B.adminId));
});

test('2. attended but no review: exact audience, creates a draft', async () => {
  const t = await setup();
  const campaignId = makeDraft(t);
  const expected = expectedIds(t.db, t.eventA, { reviewed: false });

  assert.ok(expected.length > 0);
  assert.deepEqual(recipientIds(t.db, campaignId), expected);
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', campaignId).status, 'draft');
  // No no-shows, no reviewers
  const bad = t.one(
    `SELECT COUNT(*) AS n FROM campaign_recipients cr
     WHERE cr.campaign_id = ? AND (
       EXISTS (SELECT 1 FROM attendance a WHERE a.participant_id = cr.participant_id AND a.attended = 0)
       OR EXISTS (SELECT 1 FROM reviews r WHERE r.participant_id = cr.participant_id))`, campaignId).n;
  assert.equal(bad, 0);
  // A draft with no explicit filter is refused by code
  const unfiltered = executeTool(t.ctx(t.A), 'createCampaignDraft', draftArgs(t.eventA, {}));
  assert.equal(unfiltered.status, 'blocked');
});

test('3. thank-you: only participants who left a review', async () => {
  const t = await setup();
  const out = executeTool(t.ctx(t.A), 'createCampaignDraft', draftArgs(t.eventA, { attended: true, hasReview: true }));
  assert.equal(out.status, 'success');
  assert.deepEqual(recipientIds(t.db, out.result.campaignId), expectedIds(t.db, t.eventA, { reviewed: true }));
  assert.equal(out.result.recipientCount, t.one('SELECT COUNT(*) AS n FROM reviews WHERE event_id = ?', t.eventA).n);
});

test('4. approval gate: sendCampaign on a draft is blocked and logged', async () => {
  const t = await setup();
  const id = makeDraft(t);
  const out = executeTool(t.ctx(t.A, 'send it now'), 'sendCampaign', { campaignId: id });

  assert.equal(out.status, 'blocked');
  assert.equal(t.one('SELECT COUNT(*) AS n FROM jobs').n, 0);
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', id).status, 'draft');
  const log = t.one(`SELECT status, tool_name FROM tool_call_logs WHERE tool_name = 'sendCampaign'`);
  assert.deepEqual({ ...log }, { status: 'blocked', tool_name: 'sendCampaign' });
  // The LLM has no approve tool at all
  assert.equal(executeTool(t.ctx(t.A), 'approveCampaign', { campaignId: id }).status, 'error');
});

test('5. approve + enqueue is atomic', async () => {
  const t = await setup();
  const app = t.appWith();

  // Failure inside the transaction rolls everything back
  const failing = makeDraft(t);
  assert.throws(() => approveCampaign(t.db, t.A, failing, { enqueue() { throw new Error('boom'); } }));
  assert.deepEqual({ ...t.one('SELECT status, approved_at, approved_by_admin_id FROM campaigns WHERE id = ?', failing) },
    { status: 'draft', approved_at: null, approved_by_admin_id: null });
  assert.equal(t.one('SELECT COUNT(*) AS n FROM jobs').n, 0);

  // Success: approved + exactly one pending job, approver recorded
  const res = await authed(app, 'post', `/api/campaigns/${failing}/approve`, t.A);
  assert.equal(res.status, 200);
  const c = t.one('SELECT status, approved_by_admin_id, approved_at FROM campaigns WHERE id = ?', failing);
  assert.equal(c.status, 'approved');
  assert.equal(c.approved_by_admin_id, t.A.adminId);
  assert.ok(c.approved_at);
  const jobs = t.db.prepare('SELECT status, brand_id FROM jobs').all();
  assert.deepEqual(jobs.map((j) => ({ ...j })), [{ status: 'pending', brand_id: t.A.brandId }]);
  // Approving again is rejected and does not create a second job
  assert.equal((await authed(app, 'post', `/api/campaigns/${failing}/approve`, t.A)).status, 409);
  assert.equal(t.one('SELECT COUNT(*) AS n FROM jobs').n, 1);
});

test('6. queue retry after a mid-batch crash delivers each recipient exactly once', async () => {
  const t = await setup();
  const id = makeDraft(t);
  approveCampaign(t.db, t.A, id);
  const expected = recipientIds(t.db, id);
  const now = new Date(Date.now() + 1000); // after the job's run_at, so it is due

  let calls = 0;
  const crashy = (db, args) => { if (++calls === 4) throw new Error('simulated crash'); simulateDelivery(db, args); };
  assert.equal(runWorkerOnce(t.db, { deliver: crashy, now }).outcome, 'retry_scheduled');
  assert.equal(t.one('SELECT COUNT(*) AS n FROM delivery_logs WHERE campaign_id = ?', id).n, 3); // partial progress
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', id).status, 'approved');     // not sent yet
  assert.equal(runWorkerOnce(t.db, { now }), null);                                             // backoff: not due yet

  const later = new Date(now.getTime() + 60 * 60 * 1000);
  assert.equal(runWorkerOnce(t.db, { now: later }).outcome, 'completed');
  assert.equal(runWorkerOnce(t.db, { now: later }), null); // running the worker again does nothing

  const rows = t.db.prepare('SELECT participant_id FROM delivery_logs WHERE campaign_id = ? ORDER BY participant_id').all(id);
  assert.deepEqual(rows.map((r) => r.participant_id), expected); // each exactly once
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', id).status, 'sent');
  assert.equal(executeTool(t.ctx(t.A), 'getCampaignStats', { campaignId: id }).result.deliveredCount, expected.length);
  // Re-delivering the same person is a no-op thanks to UNIQUE + INSERT OR IGNORE
  simulateDelivery(t.db, { brandId: t.A.brandId, campaignId: id, participantId: expected[0] });
  assert.equal(t.one('SELECT COUNT(*) AS n FROM delivery_logs WHERE campaign_id = ?', id).n, expected.length);
});

test('7. a job that keeps failing stops at max_attempts and never marks the campaign sent', async () => {
  const t = await setup();
  const app = t.appWith();
  const id = makeDraft(t);
  approveCampaign(t.db, t.A, id);
  const alwaysFail = () => { throw new Error('alice@example.com exploded'); };

  const outcomes = [];
  for (let i = 1; i <= 6; i++) {
    const r = runWorkerOnce(t.db, { deliver: alwaysFail, now: new Date(Date.now() + i * 3 * 60 * 60 * 1000) });
    outcomes.push(r?.outcome ?? null);
  }
  assert.deepEqual(outcomes, ['retry_scheduled', 'retry_scheduled', 'failed', null, null, null]);
  const job = t.one('SELECT status, attempts, max_attempts, last_error FROM jobs');
  assert.deepEqual({ ...job }, { status: 'failed', attempts: 3, max_attempts: 3, last_error: 'SEND_FAILED' }); // no PII in last_error
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', id).status, 'approved');
  assert.equal(t.one('SELECT COUNT(*) AS n FROM delivery_logs WHERE campaign_id = ?', id).n, 0);

  // The admin can safely retry a failed job
  const retry = await authed(app, 'post', `/api/campaigns/${id}/retry`, t.A);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.displayStatus, 'Queued');
  assert.equal(runWorkerOnce(t.db, { now: new Date(Date.now() + 24 * 60 * 60 * 1000) }).outcome, 'completed');
  assert.equal(t.one('SELECT status FROM campaigns WHERE id = ?', id).status, 'sent');
});

test('8. ambiguous audience guard asks a question and creates nothing', async () => {
  const t = await setup();
  // If the guard failed, this model would happily draft something. It must never be called.
  const provider = createScriptedProvider([{ toolCalls: [{ id: '1', name: 'createCampaignDraft', args: draftArgs(t.eventA, { attended: true }) }] }]);
  const app = t.appWith(provider);
  const before = [t.one('SELECT COUNT(*) AS n FROM campaigns').n, t.one('SELECT COUNT(*) AS n FROM jobs').n];

  for (const message of ['Send it to the usual people.', 'Send to our regulars']) {
    const res = await authed(app, 'post', '/api/chat', t.A).send({ message });
    assert.equal(res.status, 200);
    assert.equal(res.body.clarification, true);
    assert.match(res.body.reply, /\?|which audience/i);
    assert.deepEqual(res.body.toolCalls, []);
  }
  assert.equal(provider.calls, 0);
  assert.deepEqual([t.one('SELECT COUNT(*) AS n FROM campaigns').n, t.one('SELECT COUNT(*) AS n FROM jobs').n], before);
  assert.equal(t.one('SELECT COUNT(*) AS n FROM tool_call_logs').n, 0);
});

test('9. tool-call audit log stores context and never leaks raw emails', async () => {
  const t = await setup();
  const email = 'someone.private@example.org';
  const out = executeTool(
    t.ctx(t.A, `Invite attendees and cc ${email}`),
    'createCampaignDraft',
    { ...draftArgs(t.eventA, { attended: true, hasReview: false }), message: `Reply to ${email}`, brandId: 999, email },
  );
  assert.equal(out.status, 'success');

  const log = t.one(`SELECT * FROM tool_call_logs WHERE tool_name = 'createCampaignDraft'`);
  assert.equal(log.brand_id, t.A.brandId);
  assert.equal(log.admin_id, t.A.adminId);
  assert.equal(log.status, 'success');
  assert.match(log.user_message, /Invite attendees/);
  const input = JSON.parse(log.sanitized_input_json);
  assert.equal(input.eventId, t.eventA);
  assert.equal(input.brandId, '[redacted]');
  const summary = JSON.parse(log.result_summary_json);
  assert.equal(summary.campaignId, out.result.campaignId);
  assert.ok(summary.recipientCount > 0);

  // No raw email anywhere in the log row, and no seeded participant emails either
  const everything = JSON.stringify(log);
  assert.ok(!everything.includes(email));
  assert.ok(!/@/.test(everything.replace(/\[redacted-email\]/g, '')));
  // Blocked and error calls are logged too
  executeTool(t.ctx(t.A), 'sendCampaign', { campaignId: out.result.campaignId });
  executeTool(t.ctx(t.A), 'getCampaignStats', { campaignId: 999999 });
  const statuses = t.db.prepare('SELECT status FROM tool_call_logs ORDER BY id').all().map((r) => r.status);
  assert.deepEqual(statuses, ['success', 'blocked', 'error']);
});
