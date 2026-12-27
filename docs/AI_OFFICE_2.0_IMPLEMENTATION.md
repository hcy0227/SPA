# 美瑀SPA美學 AI Office 2.0 — Intelligence Core

> Status: Phase 1 code drafted on feature branch; not deployed. Production behavior remains unchanged.

## Goals

Upgrade the existing instruction-driven office into a permission-bounded, evidence-based multi-agent workflow. Preserve the current GitHub Pages UI, Supabase project, `ai-office-api`, `beauty-spa-ai-bridge`, Muse scheduler, existing knowledge, tasks, and audit history.

## Current verified baseline

- The browser client sends GPT messages to `ai-office-api` using action `gpt_chat`.
- GPT currently uses a single configured model (default `openai/gpt-oss-20b`) through an OpenAI-compatible Responses endpoint.
- Phase 1 branch code adds explicit instructions for outcome-first reasoning, multi-step decomposition, GPT/Muse role separation, deliverable and acceptance criteria, evidence-based completion claims, and approved-memory usage. A machine-validated plan schema and dependency scheduler are not yet implemented.
- Phase 1 branch code now fetches up to 100 approved shared knowledge rows, ranks them against the current message (title/category/content weighting), selects up to 12, and caps the injected context at 8,000 characters. This is keyword relevance ranking, not semantic embeddings.
- The Responses loop is capped at four tool rounds and six calls per round; output is capped at 700 tokens and reasoning effort is low.
- Available bridge tools cover shared-memory reads/proposals, task create/list/get/claim/start, heartbeat, logs/results, and review submission. The GPT client intentionally has no task-completion tool.
- On the current production `main`, the browser's “all AI” mode sends the same user message independently to GPT and Muse in parallel. The feature branch replaces this with sequential GPT planning → Muse execution → GPT review, but it is not live until tested and deployed.

## Non-negotiable guardrails

1. User remains the highest authority.
2. No autonomous public publishing, customer messaging, payments, price/discount changes, deletion, sensitive customer-data mutation, Secrets changes, or production deployment.
3. Any high-impact action must become an approval request with a clear diff/preview and explicit human approval.
4. Never treat an unapproved memory proposal as approved knowledge.
5. Never claim a task is done without a persisted result and independently checkable evidence.
6. Preserve existing database rows and history. No destructive migration or bulk rewrite in this phase.
7. Every task and subtask must carry a stable idempotency key to prevent duplicate dispatch.

## Phase 1 and Phase 2 branch implementation (not deployed)\n\n- Imported the currently deployed `ai-office-api` v12 source into `supabase/functions/ai-office-api/index.ts` on the feature branch.\n- Added keyword-ranked approved-memory retrieval and expanded the relevant context budget.\n- Strengthened the GPT operating protocol for task planning, GPT/Muse collaboration, result verification, and truthful status reporting.\n- Static source checks confirm the retrieval helper and instructions are present, the GPT task-completion tool remains absent, and memory proposals remain approval-gated. No live API execution or Deno type-check has been run yet.\n- Phase 2 changes `spa_ai_cloud.js` all-agent mode from parallel independent calls to a sequential handoff: GPT planning → Muse task dispatch and result polling → GPT evidence-based review. The handoff plan is also persisted separately in the existing task `input_payload` (`plan`, `collaboration_mode`, `plan_version`) while the readable handoff remains in `message`; no schema migration is required. General Q&A can return with `[NO_DISPATCH]` and avoid creating a Muse task. GPT planning failure stops dispatch. The handoff payload is bounded to fit the existing Muse task endpoint limit. Existing GPT-only and Muse-only modes are preserved.\n- The collaborative flow only asks GPT to review persisted Muse results when a terminal result with content is returned. `needs_approval` remains pending human review; blocked tasks do not expose an approval-complete action. A timeout leaves the task tracked as pending and does not claim completion.\n- Static branch checks passed for ordering, evidence handoff, no-dispatch path, payload bounds, and preservation of single-agent modes. No browser runtime test, JavaScript parser check, or live GPT/Muse end-to-end run has been performed.\n- No Supabase function deployment, database write, migration, Secret change, merge, or production UI change was made.\n\n## Target architecture

### A. Intent and context resolver
- Parse the user's request into: goal, desired outcome, constraints, deadline, budget, known facts, unknowns, and risk level.
- Retrieve only relevant approved memories using a relevance-ranked query (keyword/full-text first; embeddings only if an existing free/available vector capability is verified).
- Distinguish advice requests from execution requests. Do not create tasks for ordinary discussion unless the user asks for action or the workflow explicitly requires it.
- Ask one concise question only when a missing fact blocks safe or meaningful progress.

### B. Planning engine
Return a validated plan object with:
- `goal`, `success_criteria`, `assumptions`, `unknowns`, `risk_level`
- ordered `steps[]`, each with `step_id`, `objective`, `owner`, `dependencies[]`, `inputs[]`, `tools_allowed[]`, `deliverable`, `verification`
- `approval_gates[]` and `fallback_strategy`

Plan validation must reject missing owners, circular dependencies, unknown tools, duplicate step IDs, and steps whose requested actions exceed the assigned agent's permissions.

### C. Agent registry and delegation
- Define each agent's role, expertise, permitted task types, available tools, forbidden actions, and output schema.
- GPT acts as strategy/planning/review lead; Muse acts as operations coordinator/executor.
- Specialist agents are logical roles initially, not fake independent AI identities. Do not claim a specialist executed work unless a real model/tool invocation and result record exist.
- Dispatch only dependency-ready subtasks. Persist parent/child task relationships and idempotency keys.
- If the current schema lacks parent/dependency/agent-registry fields, add a backward-compatible migration only after schema inspection and migration tests. Do not guess column names.

### D. Evidence-based execution and review
- Standard lifecycle: planned -> queued -> claimed -> in_progress -> submitted_for_review -> approved/completed OR needs_revision/blocked/failed.
- Preserve current status compatibility; map new lifecycle states only after checking existing constraints and consumers.
- Each worker must write structured logs and a result containing deliverable, evidence, limitations, and follow-up.
- Reviewer checks the stated success criteria against the persisted result. A natural-language “done” message is not proof.
- Bounded retry policy: retry transient failures only; no infinite loops. Escalate repeated failures to the user.

### E. Shared memory and learning
- Separate durable facts, user-approved decisions, SOPs, task outcomes, and lessons learned.
- Retrieval must filter to approved + active + shared scope before relevance ranking.
- Store provenance, version, confidence/verification status, and expiry/review date where appropriate.
- Lessons learned are proposals until approved; never silently convert an inference into a fact.

### F. Observability
- Provide a trace ID across planning, child tasks, tool calls, logs, results, and review.
- Report planned vs executed steps, elapsed time, retry count, evidence links/IDs, blocked reasons, and approval gates.
- Distinguish queued, started, submitted for review, approved, and completed in UI and reports.

## Implementation sequence

### Phase 0 — baseline and contracts
- Inventory deployed Edge Function source, database schema, bridge tool schemas, current task statuses, and UI callers.
- Add tests/fixtures for plan validation, permission gates, idempotency, and task lifecycle compatibility.
- No database writes or deployment.

### Phase 1 — planning core
- Add a server-side planning protocol to `gpt_chat`.
- Produce a concise user-facing plan and a machine-readable validated plan for execution requests.
- Add relevant-memory retrieval without changing existing knowledge records.
- Keep the current single-model fallback; model routing is a later phase and must not require new Secrets.

### Phase 2 — controlled delegation
- Add parent/child task support only after schema inspection.
- Let GPT create dependency-aware subtasks; Muse claims only tasks assigned to Muse.
- Require structured result + evidence + review submission.
- Keep completion approval separate from worker execution.

### Phase 3 — review and learning
- Add independent review criteria and bounded correction loops.
- Write lessons as pending memory proposals; user approval remains required.

### Phase 4 — UI and operations
- Show plans, subtasks, owners, dependencies, evidence, approvals, and blockers in the existing office UI.
- Add a daily health report for stalled tasks, failed jobs, duplicate attempts, and unresolved approvals.

## Acceptance tests

1. Ambiguous low-risk request: system identifies the goal and asks at most one blocking question.
2. Clear execution request: produces a valid plan with ordered steps, owners, dependencies, deliverables, and verification.
3. Dependency test: a dependent task is not dispatched before its prerequisite succeeds.
4. Idempotency test: replaying the same dispatch does not create duplicate tasks.
5. Permission test: forbidden external/high-impact action is blocked and converted to an approval gate.
6. Evidence test: no task is reported completed without persisted result/evidence and review.
7. Memory test: pending proposals never appear in approved-memory retrieval.
8. Failure test: transient errors retry within a bounded limit; repeated failures are escalated.
9. Regression test: existing login, chat, Muse polling, shared memory, schedule UI, and existing task records remain functional.

## Immediate next engineering action

Inspect the deployed `ai-office-api` source and the actual `ai_ops` schema. Then implement Phase 1 in a feature branch with focused tests. Do not deploy until the user explicitly approves a tested release.
