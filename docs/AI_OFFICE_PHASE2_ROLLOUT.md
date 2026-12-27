# AI Office Phase 2 — Shared Memory, Task Lifecycle, and Scheduling

## Scope and safety boundary

This PR prepares the Phase 2 implementation only. It does not apply SQL to the live Supabase project, deploy Edge Functions, change Edge Function Secrets, or modify existing task/knowledge rows.

## Shared memory

- Reuse `ai_ops.knowledge`; do not replace or truncate it.
- Human-approved entries are the authoritative shared memory.
- Muse/agent-authored changes are proposals until an office owner approves them.
- Keep a version number and append-only audit events for every approved change.
- Keep the `ai_ops` schema private; do not grant browser roles direct table access.
- ChatGPT product Memory is not directly accessible to this API. Only content explicitly synchronized through an authenticated action can be shared.

## Task lifecycle

Use the existing supported states: `queued`, `claimed`, `in_progress`, `blocked`, `needs_approval`, `completed`, `failed`, `cancelled`.

- Agents heartbeat while working.
- Agents explicitly submit completed work for review using `needs_approval`.
- The office owner approves completion or sends the task back to `queued`.
- A stale-task sweep may move old work to `blocked`, or to `needs_approval` if a result already exists.
- Do not mass-rewrite existing in-progress tasks during migration. Review and transition them through the normal workflow.

## Scheduling: important distinction

`spa_schedules.json` is a display/configuration file for the office UI. It is not a scheduler and does not execute jobs.

The live project audit found no `cron.job` or `net.http_request_queue` relation at the time of inspection. Therefore the displayed five-minute schedule must remain marked as planned, not enabled.

The actual five-minute execution loop must be owned by Muse's own recurring automation (poll, claim, execute, report). A Supabase Cron job can supplement this with health/stale-task checks, but cannot wake an external Muse agent unless Muse exposes a supported trigger endpoint.

## Proposed rollout after PR review

1. Review the SQL and API changes in this PR.
2. Confirm the office owner membership bootstrap from the existing office snapshot.
3. Apply the SQL schema proposal through the approved migration process.
4. Deploy the Edge Functions separately after checking the active model/provider configuration. Do not change Secrets as part of this PR.
5. Verify memory proposal → owner approval → GPT/Muse read.
6. Verify Muse heartbeat → submit-for-review → owner approval/rework.
7. Only then configure the five-minute Muse recurring poll. Do not claim it is active before a live end-to-end test.

## Known deployment blocker to verify

The current `ai-office-api` source calls the OpenAI Responses endpoint and checks `OPENAI_API_KEY`. Previous setup notes mention using a Groq key in that Secret. Do not change the Secret blindly. Before deployment, confirm which provider/key is actually configured and make the endpoint/model configuration consistent in a separately reviewed change.
