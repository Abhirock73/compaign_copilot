# AI Log

How AI was used on this project and where it was wrong. Facts below come from this repository's git history, test suite and the checks listed under "How I verified AI output".

## AI tools used

| Tool | What I used it for |
|---|---|
| **Claude Code** (Claude Sonnet 5.5, model ID `claude-sonnet-5-5`) | Initial MERN draft, the pre-rebuild audit, and rebuilding the app from scratch in 7 commits: Node.js + Express, `better-sqlite3` with plain SQL, React/Vite client, `node --test` tests, README. |
| **Gemini** | Explaining the assignment brief; comparing SQLite vs PostgreSQL vs MongoDB Atlas; drafting the audit and rebuild prompts; drafting commit messages. |
| **Runtime LLM API** (used by the running app for chat tool-calling) | `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-3.8-flash` as set in my local `.env`. The adapter (`server/src/agent/llmProvider.js`) also supports `groq` and `openai-compatible`. Not exercised by the automated tests, which use a scripted fake LLM. |

## Key prompts

1. **Pre-rebuild audit prompt.** Before changing any code, audit the initial AI-generated draft for: brand isolation (is `brand_id` ever taken from the client or the model?), the human approval gate (can the LLM send an unapproved campaign?), an idempotent/retry-safe queue, a complete tool-call audit log, and secret/PII hygiene.
2. **From-scratch rebuild prompt.** Rebuild as Node.js + Express + plain-SQL `better-sqlite3` + React (Vite): 11 tables, `brand_id` only from the JWT, `campaigns.status` strictly `draft | approved | sent`, four required tools plus a read-only `listEvents`, no approve tool for the LLM, atomic approve + enqueue, a retry-safe `delivery_logs` queue with `max_attempts`, a code-level ambiguous-audience guard, `:memory:` tests with a mocked LLM, delivered as 7 separate commits.
3. **Step-by-step review prompt.** Work one commit at a time, show files and the suggested commit message, check `git status` before committing, and never `git push`.

## How I verified AI output

Only checks that actually happened:

- `npm test` in `server/` (`node --test`): **9 tests, 9 pass, 0 fail**. All are in `server/tests/campaign-copilot.test.js` (shared setup in `server/tests/helpers.js`), run on in-memory SQLite with a scripted fake LLM and no network:
  1. brand isolation: Brand A cannot see or touch Brand B data
  2. attended but no review: exact audience, creates a draft
  3. thank-you: only participants who left a review
  4. approval gate: sendCampaign on a draft is blocked and logged
  5. approve + enqueue is atomic
  6. queue retry after a mid-batch crash delivers each recipient exactly once
  7. a job that keeps failing stops at max_attempts and never marks the campaign sent
  8. ambiguous audience guard asks a question and creates nothing
  9. tool-call audit log stores context and never leaks raw emails
- During the build, throwaway smoke scripts (since deleted) exercised each commit's behaviour against `:memory:` SQLite, including the 4 prompt types through a scripted LLM, and the real LLM adapter against a local fake HTTP server.
- `client`: `npm run build` (Vite) completed successfully (37 modules transformed).
- `git status` was clean after the 7 commits (`git log --oneline` shows 7 commits, `2e7916c` through `ba9fd4e`).
- Not done by the AI: any run of the real UI against a live LLM.

> **TODO (add after recording the demo):** manual UI results: logged in as each brand, the 4 prompt types (invite non-reviewers, thank reviewers, "how many people got the last campaign?", "Send it to the usual people"), Approve -> worker -> Sent, and a cross-brand check.

## Bugs / mistakes the AI made

### Found in the pre-rebuild audit of the initial AI-generated draft
These were reported from my audit of the original draft, which is not part of this repository. Each is covered in the rebuild by the named test.

1. **Non-atomic approve + enqueue.** A crash between approving a campaign and queuing its send job could leave the campaign stuck as "Queued" with no job and no retry button.
   - **Fix:** approval and job insert now run inside one `db.transaction(...)` (`approveCampaign` in `server/src/queue/campaignActions.js`). `campaigns.status` stays strictly `draft | approved | sent`; "Queued/Sending/Failed" are derived from `jobs`. A failed job can be re-queued with `POST /api/campaigns/:id/retry`.
   - **Test:** `5. approve + enqueue is atomic` (forced failure rolls back to `draft` with no job); retry is exercised in `7. a job that keeps failing stops at max_attempts and never marks the campaign sent`.
2. **Infinite retry loop.** A job whose worker kept crashing could be retried forever.
   - **Fix:** jobs are only claimed while `attempts < max_attempts`; once exhausted they are marked `failed`, and the campaign is never marked `sent`.
   - **Test:** `7. a job that keeps failing stops at max_attempts and never marks the campaign sent`.
3. **Prompt-only safety guards.** Handling "the usual people" relied only on the LLM system prompt, and the model could draft a campaign to everyone at an event with no attendance/review filter.
   - **Fix:** a code-level guard (`server/src/agent/guard.js`) answers vague audiences with a clarifying question before the LLM or any tool runs, and `createCampaignDraft` is blocked in code unless `attended` and/or `hasReview` is given.
   - **Tests:** `8. ambiguous audience guard asks a question and creates nothing`; the unfiltered-draft refusal is asserted in `2. attended but no review: exact audience, creates a draft`.
4. **Smaller issues in the draft, all addressed in the SQLite rebuild:** the tool log lacked `user_message` and stored raw arguments; error logs could include emails or typed text; the seed was not idempotent without wiping data; the demo password had a hardcoded default. Now: `tool_call_logs` stores `user_message` with redacted input (test `9. tool-call audit log stores context and never leaks raw emails`), the seed uses `INSERT OR IGNORE` and is safe to re-run, and `DEMO_ADMIN_PASSWORD` has no default (the seed refuses to run without it).

### Found during the 7-commit rebuild
- **Test 6 failed on its first run** (`6. queue retry after a mid-batch crash delivers each recipient exactly once`): the AI-written test created its "now" timestamp before approving the campaign, so the job's `run_at` was a few milliseconds later and the worker correctly saw nothing due (`Cannot read properties of null (reading 'outcome')`). This was a test-setup mistake, not an application bug. **Fix:** the test now uses a "now" after the job's `run_at`. Result: 9/9 passing. No other failing tests or application bugs occurred during the 7 commits.

## What I would still double-check

- **Live LLM behaviour.** Tests use a scripted fake model, so real Gemini behaviour on varied phrasings is untested: does it pick the right event from `listEvents`, set `hasReview` correctly, and avoid inventing ids? The code guards (required filter, approval gate, brand scoping) hold regardless, but answer quality depends on the model.
- **Guard coverage.** The ambiguous-audience guard is a regex list. Other vague phrasings could slip past it to the model (the required-filter rule in `createCampaignDraft` is the backstop).
- **Snapshot recipients.** Recipients are copied when the draft is created, so someone who leaves a review after the draft but before sending still gets the "please review" invite. A live re-check before send is not implemented.
- **SQLite limits.** SQLite is single-writer and the worker is a polling loop; under load or with several workers, PostgreSQL plus a dedicated queue would be the safer choice.
- **Seed/idempotency in a real database.** Tests cover `:memory:`; re-running `seed` against an existing `dev.db` was verified on in-memory data only.
