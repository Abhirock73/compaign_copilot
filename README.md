# Campaign Copilot

An admin chat assistant for brand marketers. An admin types a request ("Invite everyone who attended last week's webinar but hasn't left a review"), the AI finds the audience and **drafts** a campaign, and a **human clicks Approve** before anything is "sent". Sending is simulated: it writes rows to `delivery_logs`. No real email, SMS or webhook exists anywhere in this code.

Stack: Node.js + Express, SQLite (`better-sqlite3`, plain SQL), React (Vite), JWT auth, a SQLite-backed job queue with a separate worker, and any OpenAI-compatible LLM API (Gemini, Groq, ...).

> **TODO (owner to finalize):** *Add the exact wording from my JD / coordinator confirming whether a JavaScript/Node.js stack is acceptable for this assignment instead of Laravel.* This project implements the functional, safety, testing and documentation requirements using React + Node.js + SQLite; I have not claimed any approval here.

## Zero external services

SQLite is a single local file (`dev.db`). There is no database server, no Redis, no Docker. The only external call is the LLM API, and tests never make it.

## Setup

Requires Node.js 20+ (developed on 22).

```bash
# 1. Install
cd server && npm install
cd ../client && npm install
cd ..

# 2. Configure (from the repo root)
cp .env.example .env
#   then edit .env: set JWT_SECRET, DEMO_ADMIN_PASSWORD, and (for chat) LLM_* values
#   JWT_SECRET example:  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 3. Create tables and demo data (safe to re-run)
cd server
npm run migrate
npm run seed

# 4. Run (three terminals)
npm start            # API on http://localhost:3001      (in server/)
npm run worker       # job worker that does the "sending" (in server/)
npm run dev          # React UI on http://localhost:5173  (in client/)

# 5. Tests (no API key, no network, in-memory SQLite)
npm test             # in server/
```

On Windows PowerShell use `Copy-Item .env.example .env` instead of `cp`.

**Demo logins** (password is whatever you set as `DEMO_ADMIN_PASSWORD`):
- `admin@bloom.example.com` : Bloom & Co (Demo)
- `admin@zephyr.example.com` : Zephyr Outdoors (Demo)

**LLM setup:** set `LLM_PROVIDER` to `groq`, `gemini` or `openai-compatible` (the last also needs `LLM_BASE_URL`), plus `LLM_API_KEY` and `LLM_MODEL`. Check your provider's docs for current free-tier model names. Without LLM settings everything works except the chat box (it answers 503).

## Try these prompts

1. "Invite everyone who attended last week's webinar but hasn't left a review." -> draft + recipient count, click **Approve**, run the worker, watch the badge go Queued -> Sending -> Sent.
2. "Send a thank-you to the people who did leave a review."
3. "How many people got the last campaign?" -> unique delivery count from `delivery_logs`.
4. "Send it to the usual people." -> a clarifying question; nothing is drafted.

## Architecture and design decisions

```
React UI --JWT--> Express routes --> tools (audited) --> SQLite
                        |                                  ^
                        +-- POST /approve (human only) --> jobs table --> worker --> delivery_logs
```

**Brand isolation.** `brandId` comes only from the verified JWT (`req.auth`). It is never read from a body, query, URL or LLM tool argument; tools simply ignore such arguments. Every query filters on `brand_id` (or joins through a table that does). Another brand's campaign/event id returns 404, indistinguishable from "does not exist".

**Human approval gate.** The LLM has five tools and none can approve. `sendCampaign` only queues a job if the campaign is already `approved`; for a draft it returns `blocked` (and logs it). Approval exists only as `POST /api/campaigns/:id/approve`, called by the Approve button. Approval flips `draft -> approved` and inserts the job in one `db.transaction`, so a campaign can never be approved without a job.

**Status model.** `campaigns.status` is only `draft | approved | sent`. Labels like Queued / Sending / Failed are derived from the latest row in `jobs`.

**Idempotent, retry-safe queue.** `delivery_logs` has `UNIQUE(campaign_id, participant_id)` and the worker uses `INSERT OR IGNORE`, so a retry or a crash halfway through can never double-send or double-count. The campaign becomes `sent` only after every recipient has a delivery row. Jobs are claimed atomically (`pending`, `attempts < max_attempts`, `run_at <= now`), retried with exponential backoff, and marked `failed` at `max_attempts`, without ever marking the campaign `sent`. A failed job can be retried from the UI (`POST /api/campaigns/:id/retry`). A crashed worker's stuck `processing` job is recovered after 5 minutes. Job errors store a fixed code (e.g. `SEND_FAILED`), never an exception message.

**Ambiguous audience guard in code.** `agent/guard.js` matches phrases like "usual people", "regulars", "same crowd", "like last time" and answers with a clarifying question *before* the LLM or any tool runs. `createCampaignDraft` additionally refuses to run without an explicit `attended` / `hasReview` filter, so even a misbehaving model cannot draft to "everyone".

**LLM <-> tool boundary.** The model only sees tool names, schemas and tool results. Results are minimal (ids, names, counts; no emails or notes). All tool runs go through one function, `executeTool`, which writes `tool_call_logs` for every call, including `blocked` and `error`, with redacted input and a counts-only summary.

**Snapshot recipients (trade-off).** A draft copies its recipients into `campaign_recipients` when it is created. That makes "who exactly will get this" reviewable and stable. The downside: if someone leaves a review *after* the draft is created, they will still receive the "please review" invite. The fix is a live re-check right before sending (see below).

**PII hygiene.** No emails, notes, prompts, passwords, tokens or keys in console logs. Errors returned to clients are generic. Audit logs redact emails and sensitive keys. Secrets are read only from `.env` (git-ignored) and the server refuses to start without `JWT_SECRET`.

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/auth/login` | returns JWT |
| GET | `/api/auth/me` | |
| POST | `/api/chat` | `{ message, history? }` |
| GET | `/api/campaigns`, `/api/campaigns/:id` | includes derived `displayStatus` |
| POST | `/api/campaigns/:id/approve` | human only; draft -> approved + job |
| POST | `/api/campaigns/:id/retry` | re-queue a failed job |
| GET | `/api/events`, `/api/events/:id` | |
| GET | `/api/participants` | `eventId`, `attended`, `hasReview`, `search` |
| GET | `/api/tool-logs` | latest 50 audit rows |

## Project layout

```
server/src/config.js        env loading + fail-fast validation
server/src/db/              connection (pragmas), schema.sql, migrate, seed
server/src/middleware/      JWT auth -> req.auth
server/src/tools/           the 5 tools + audited executeTool + redaction
server/src/agent/           guard, tool-call loop, LLM adapter, mock provider
server/src/queue/           enqueue, approve/retry, job logic, worker script
server/src/routes/          auth, chat, campaigns, events/participants/tool-logs
server/tests/               node --test, in-memory SQLite, scripted fake LLM
client/                     Vite + React UI
```

## What I would fix next

- **PostgreSQL + Redis/BullMQ** for horizontal scale and multiple workers (SQLite is single-writer).
- **Role-based access** (admin vs. viewer vs. approver) and optionally a "second person must approve" rule.
- **Rate limiting** on login and chat, and login lockout.
- **Pagination** for campaigns, participants and audit logs.
- **Live review re-check before send**, to drop people who reviewed after the draft was created.
- **Encrypt PII at rest, retention policy**, and a real unsubscribe/consent model.
- Real email provider behind the existing delivery function, with provider-side idempotency keys.
- Streaming chat responses, and richer ambiguity detection (e.g. an LLM-based classifier on top of the regex guard).
