// The five tools the LLM may call. Each run(db, auth, args) returns
// { result } (shown to the LLM) and { summary } (stored in the audit log: counts/IDs only).
// Each tool reads only the args it declares; anything else (e.g. a brandId) is ignored.
import { ToolBlocked, ToolError } from './errors.js';
import { findParticipants } from './participants.js';
import { enqueueSendJob } from '../queue/enqueue.js';

const MAX_LISTED = 25;
const asBool = (v) => (v === undefined || v === null ? undefined : v === true || v === 'true');
const asId = (v) => (v === undefined || v === null ? undefined : Number.isInteger(Number(v)) ? Number(v) : NaN);
const text = (v, max) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : null);

function getCampaign(db, brandId, campaignId) {
  const c = db.prepare('SELECT * FROM campaigns WHERE id = ? AND brand_id = ?').get(campaignId, brandId);
  if (!c) throw new ToolError('Campaign not found');
  return c;
}

export const tools = {
  listEvents: {
    description: 'List this brand\'s events (id, title, ISO date, newest first). Use it to find "last week\'s webinar".',
    parameters: { type: 'object', properties: {} },
    run(db, auth) {
      const events = db.prepare('SELECT id, title, date FROM events WHERE brand_id = ? ORDER BY date DESC').all(auth.brandId);
      return { result: { events }, summary: { count: events.length, eventIds: events.map((e) => e.id) } };
    },
  },

  searchParticipants: {
    description: 'Find participants of this brand. attended/hasReview filters need an eventId. Returns a count and a short list of id+name.',
    parameters: {
      type: 'object',
      properties: {
        eventId: { type: 'integer' },
        attended: { type: 'boolean' },
        hasReview: { type: 'boolean' },
        search: { type: 'string', description: 'Part of a participant name' },
      },
    },
    run(db, auth, args) {
      const eventId = asId(args.eventId);
      if (Number.isNaN(eventId)) throw new ToolError('eventId must be an integer');
      const rows = findParticipants(db, auth.brandId, {
        eventId, attended: asBool(args.attended), hasReview: asBool(args.hasReview),
        search: text(args.search, 100) ?? undefined,
      });
      return {
        result: { count: rows.length, participants: rows.slice(0, MAX_LISTED), truncated: rows.length > MAX_LISTED },
        summary: { count: rows.length },
      };
    },
  },

  createCampaignDraft: {
    description: 'Create a DRAFT campaign for a filtered audience of one event. Needs eventId plus attended and/or hasReview. A human must approve it before anything is sent.',
    parameters: {
      type: 'object',
      properties: {
        eventId: { type: 'integer' },
        attended: { type: 'boolean' },
        hasReview: { type: 'boolean' },
        name: { type: 'string' },
        subject: { type: 'string' },
        message: { type: 'string' },
      },
      required: ['eventId', 'name', 'subject', 'message'],
    },
    run(db, auth, args) {
      const eventId = asId(args.eventId);
      const attended = asBool(args.attended);
      const hasReview = asBool(args.hasReview);
      // Code-level guard: never draft to "everyone" without an explicit audience filter.
      if (attended === undefined && hasReview === undefined) {
        throw new ToolBlocked('An explicit audience filter (attended and/or hasReview) is required');
      }
      if (eventId === undefined || Number.isNaN(eventId)) throw new ToolError('eventId is required');
      const name = text(args.name, 120), subject = text(args.subject, 200), message = text(args.message, 5000);
      if (!name || !subject || !message) throw new ToolError('name, subject and message are required');

      const recipients = findParticipants(db, auth.brandId, { eventId, attended, hasReview });
      if (recipients.length === 0) throw new ToolError('No participants match that audience, so no draft was created');

      // Recipients are snapshotted now; see README for the trade-off.
      const campaignId = db.transaction(() => {
        const id = Number(db.prepare(
          `INSERT INTO campaigns (brand_id, event_id, name, subject, message, status, created_by_admin_id)
           VALUES (?, ?, ?, ?, ?, 'draft', ?)`
        ).run(auth.brandId, eventId, name, subject, message, auth.adminId).lastInsertRowid);
        const add = db.prepare('INSERT INTO campaign_recipients (campaign_id, participant_id) VALUES (?, ?)');
        for (const r of recipients) add.run(id, r.id);
        return id;
      })();

      const out = { campaignId, status: 'draft', recipientCount: recipients.length, needsHumanApproval: true };
      return { result: out, summary: out };
    },
  },

  getCampaignStats: {
    description: 'Unique delivery count for a campaign. Omit campaignId to use the latest sent campaign.',
    parameters: { type: 'object', properties: { campaignId: { type: 'integer' } } },
    run(db, auth, args) {
      const campaignId = asId(args.campaignId);
      if (Number.isNaN(campaignId)) throw new ToolError('campaignId must be an integer');
      const campaign = campaignId === undefined
        ? db.prepare(`SELECT * FROM campaigns WHERE brand_id = ? AND status = 'sent' ORDER BY sent_at DESC, id DESC LIMIT 1`).get(auth.brandId)
        : getCampaign(db, auth.brandId, campaignId);
      if (!campaign) throw new ToolError('No sent campaign found');

      const recipientCount = db.prepare('SELECT COUNT(*) AS n FROM campaign_recipients WHERE campaign_id = ?').get(campaign.id).n;
      const deliveredCount = db.prepare(
        'SELECT COUNT(DISTINCT participant_id) AS n FROM delivery_logs WHERE campaign_id = ? AND brand_id = ?'
      ).get(campaign.id, auth.brandId).n;
      const out = { campaignId: campaign.id, name: campaign.name, status: campaign.status, recipientCount, deliveredCount };
      return { result: out, summary: out };
    },
  },

  sendCampaign: {
    description: 'Queue an APPROVED campaign for sending. Refused for drafts: only a human can approve.',
    parameters: { type: 'object', properties: { campaignId: { type: 'integer' } }, required: ['campaignId'] },
    run(db, auth, args) {
      const campaignId = asId(args.campaignId);
      if (campaignId === undefined || Number.isNaN(campaignId)) throw new ToolError('campaignId is required');
      const campaign = getCampaign(db, auth.brandId, campaignId);

      if (campaign.status === 'draft') {
        throw new ToolBlocked('Campaign is still a draft. A human admin must approve it first.');
      }
      if (campaign.status === 'sent') {
        const out = { campaignId, status: 'sent', alreadySent: true };
        return { result: out, summary: out };
      }
      // status === 'approved'
      const job = enqueueSendJob(db, { brandId: auth.brandId, campaignId });
      if (job.status === 'failed') {
        throw new ToolBlocked('The send job failed. A human admin must retry it from the campaign page.');
      }
      const out = { campaignId, status: 'approved', jobId: job.jobId, queued: true, alreadyQueued: !job.created };
      return { result: out, summary: out };
    },
  },
};

// Shape handed to the LLM adapter (commit 5).
export const toolDefinitions = Object.entries(tools).map(([name, t]) => ({
  name, description: t.description, parameters: t.parameters,
}));
