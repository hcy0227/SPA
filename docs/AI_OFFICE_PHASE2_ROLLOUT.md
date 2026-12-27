# AI Office Phase 2 — Shared Memory, Task Lifecycle, and Scheduling

## Scope and safety boundary

This PR prepares the Phase 2 implementation only. It does not apply SQL to the live Supabase project, deploy Edge Functions, change Edge Function Secrets, or modify existing task/knowledge rows.

## Implemented API/UI in this branch

- The office UI now has a **共同記憶** tab for owner-authored entries and review of agent proposals.
- `ai-office-api`: `memory_list`, `memory_add`, `memory_review_proposal`, `task_list`, and `task_review`.
- Agent bridge: `memory_list`, `propose_memory`, `heartbeat`, `submit_for_review`, and `sweep_stale_tasks`.
- Agent proposals use an idempotency key and expected version for updates.
- Muse task results can be reviewed in the office chat; the owner can approve completion or return the task to the queue.
- `task_review` uses a compare-and-set status condition so a concurrent task transition is not overwritten.
- Global stale-task maintenance is restricted to the authenticated `muse` agent token; other agent tokens receive 403.

## Shared memory

- Reuse `ai_ops.knowledge`; do not replace or truncate it.
- Human-approved entries are the authoritative shared memory.
- Muse/agent-authored changes are proposals until an office owner approves them.
- Keep a version number and append-only audit events for every approved change.
- Keep the `ai_ops` schema private; do not grant browser roles direct table access.
- ChatGPT product Memory is not directly accessible to this API. Only content explicitly entered in the office memory tab or explicitly proposed through the authenticated agent bridge can be shared. Direct automatic synchronization from this ChatGPT conversation still requires a supported connector/action and is not claimed by this PR.

### Agent bridge action payloads

- Read approved memory: `{"action":"memory_list"}`
- Propose a new memory: `{"action":"propose_memory","proposal_action":"create","memory_key":"brand.voice","category":"品牌偏好","title":"品牌語氣","content":"...","request_key":"unique-operation-id"}`
- Propose an update: include `proposal_action:"update"`, `target_knowledge_id`, and the current `expected_version`.
- Heartbeat: `{"action":"heartbeat","task_id":"..."}`
- Submit for owner review: `{"action":"submit_for_review","task_id":"...","message":"成果已整理，等待審核"}`
- Stale-task check: `{"action":"sweep_stale_tasks"}`

After this PR is approved and deployed, the Muse Custom Connector schema must be updated to expose these actions. For work that needs owner/GPT review, Muse should use `submit_for_review`; `complete_task` remains for work that does not require a separate review.

## Task lifecycle

Use the existing supported states: `queued`, `claimed`, `in_progress`, `blocked`, `needs_approval`, `completed`, `failed`, `cancelled`.

- Agents heartbeat while working.
- Agents explicitly submit completed work for review using `needs_approval`.
- The office owner approves completion or sends the task back to `queued`.
- The owner task queue includes agent-created tasks (whose `created_by` values are `chatgpt`/`muse`), and full task-list/review access is restricted to owner/admin members. Review uses task ID plus compare-and-set status, not a mismatched auth-user/agent creator identity.
- A stale-task sweep may move old work to `blocked`, or to `needs_approval` if a result already exists.
- Do not mass-rewrite existing in-progress tasks during migration. Review and transition them through the normal workflow.

## Scheduling: important distinction

`spa_schedules.json` mirrors the latest owner-managed schedule entries in the office UI. An `enabled` flag records the configured setting, but by itself does not prove that an external Muse poller is running. The five-minute task-poll entry is present in the latest main-branch schedule configuration; its actual recurring execution must still be confirmed from Muse's own automation history or a live task-claim/heartbeat test. A Supabase Cron job can supplement health checks, but cannot wake an external Muse agent unless Muse exposes a supported trigger endpoint.


## Cloud snapshot size-limit incident (2026-12-27)

- Production function logs showed repeated HTTP 413 responses for `ai-office-api` sync requests. The request bodies were approximately 4.24–4.25 MB, while the previous API guard rejected snapshot payloads above 1.5 MB.
- This explains the repeated cloud-sync failures without requiring an authentication or database outage; the same function also returned successful 200 responses.
- The Phase 2 API raises the snapshot payload guard to 5 MiB so the observed payload fits without deleting or truncating existing chat/history data.
- The browser displays the actual sync error text in a toast instead of only showing a generic failure state.
- Production migration and Edge Function deployment were performed separately after explicit owner authorization; `ai-office-api` Version 8 and `beauty-spa-ai-bridge` Version 7 are ACTIVE. No existing snapshot rows were modified during diagnosis.

## Verification checklist

- [x] Apply the additive schema migration to production after verifying that the seeded initial owner UUID matches the existing administrator-only RLS identity in `constitution_setup.sql`; do not infer ownership from snapshot age or row order.
- [ ] Verify live owner/admin vs staff/non-member authorization with authenticated accounts.
- [ ] Add a human memory entry in the office tab; verify it appears in GPT's approved knowledge context.
- [ ] Submit a Muse memory proposal; verify it remains pending until owner approval.
- [ ] Approve a proposal; verify the version and audit event are written.
- [ ] Have Muse claim/start a task; verify heartbeat timestamp changes.
- [ ] Submit a result for review; verify the task becomes `needs_approval`.
- [ ] Approve/rework from office chat; verify status and task log.
- [ ] Verify stale sweep only changes tasks after 30 minutes without heartbeat/log activity and rejects non-Muse agent tokens.

## Proposed rollout after PR review

1. Review the SQL and API changes in this PR.
2. Verify that the migration's explicit initial owner UUID matches the existing administrator-only RLS policy in `constitution_setup.sql`; do not auto-promote an account based on snapshot ordering.
3. Apply the SQL schema proposal through the approved migration process.
4. Deploy the Edge Functions separately after checking the active model/provider configuration. Do not change Secrets as part of this PR.
5. Verify memory proposal → owner approval → GPT/Muse read.
6. Verify Muse heartbeat → submit-for-review → owner approval/rework.
7. Only then configure the five-minute Muse recurring poll. Do not claim it is active before a live end-to-end test.

## AI provider configuration

- `ai-office-api` now defaults to Groq's OpenAI-compatible Responses endpoint: `https://api.groq.com/openai/v1/responses`.
- API key lookup order: `GROQ_API_KEY`, `AI_API_KEY`, then the existing `OPENAI_API_KEY` (the last supports the prior setup where a Groq key was stored under that name).
- Default model: `openai/gpt-oss-20b`; override with `AI_MODEL`.
- Override the provider base URL with `AI_API_BASE_URL` when using another OpenAI-compatible provider. The configured base URL must expose a compatible `/responses` endpoint and support the selected model.
- No Secret was read or modified. A successful live request still requires a deployment-time health/API smoke test with the already-configured key.
- Groq's Responses API is documented as beta; check its current model compatibility before changing the default.


## Muse Custom Connector schema

The importable OpenAPI document is `docs/muse-phase2-connector-openapi.yaml`.

- Configure the existing Muse agent token as the connector's HTTP Bearer credential; never paste it into the YAML file or commit it.
- After importing, test `health`, `memory_list`, `heartbeat`, and `submit_for_review` with a non-production/test task first.
- `sweep_stale_tasks` is Muse-only and must not be scheduled until the existing in-progress queue has been reviewed and the recurring poll has been confirmed.
- The OpenAPI file describes the deployed Bridge contract; importing it into the external Muse connector still requires an authorized action in that external service.
