# AI Office Phase 3 — Specialist Workforce

## Objective

Move from a scheduler that only moves tasks to a model-backed internal workforce with role-scoped deliverables, coordination, evidence, and independent review calls.

## Execution model

1. GPT plans an execution request and emits 1–4 specialist work packages.
2. The bridge validates each role against a fixed registry and creates idempotent specialist_work tasks assigned to the GPT worker.
3. GPT creates a separate coordinate_specialists task assigned to Muse. Muse is responsible for operations coordination, tracking child task IDs, monitoring blockers, and consolidating approved outputs.
4. The recurring Muse poll invokes the GPT worker tick. Each specialist task causes a real configured-model request with a role-specific system instruction and structured JSON output.
5. Specialist results are persisted as specialist_deliverable and move to needs_approval.
6. A later GPT worker tick performs a separate evidence-based review call and records gpt_review. Approval completes the internal work package; rework returns it to the queue; blocked work remains blocked.

Specialists are role-scoped model executions, not claims of separate model vendors or separate autonomous accounts. All currently use the existing configured model/provider and existing Secrets.

## Registered roles

- marketing_strategy: positioning, local marketing strategy, campaign concepts, measurement hypotheses.
- content_editor: social copy, story drafts, short-video scripts, content calendars.
- customer_experience: non-identifying service SOPs, care-script templates, FAQ and booking experience.
- operations_analyst: internal workflow, scheduling, process and non-sensitive operating analysis.
- brand_guardian: brand consistency, tone, service-description quality and copy risk checks.

## Approval and data boundaries

- No specialist has tools or permission to publish, send messages, reply to customers, place ads, alter prices, move money, delete records, change Secrets, or access sensitive customer records.
- Customer-facing copy and customer-care templates always retain owner_approval_required=true.
- Draft completion means the internal deliverable was produced and reviewed; it does not mean the draft was published or sent.
- Any task involving sensitive customer data, finance, payments, price changes, deletion or Secrets must be blocked or escalated to the owner.
- Shared memory retrieval remains limited to approved, active, shared entries.
- No database migration is required: role, parent and child references are stored in existing input_payload and output_payload; evidence remains in existing logs/results.

## Idempotency and failure handling

- Specialist child tasks use stable idempotency keys derived from the parent plan and work-package index.
- The Muse coordinator task uses its own stable idempotency key.
- Unsupported roles, malformed JSON, missing deliverables, or model failures are blocked with an audit log; they are never marked complete.
- One worker tick handles one review or one work item, keeping execution bounded and observable.

## Acceptance checklist

- [ ] GPT plan creates at least two different specialist roles and one Muse coordinator.
- [ ] Each specialist task is claimed and started by the GPT worker and has a persisted specialist_deliverable.
- [ ] A later tick writes a separate gpt_review with approve/rework/blocked.
- [ ] Muse coordinator tracks all specialist child task IDs and submits a consolidated result for review.
- [ ] Replaying the parent idempotency key does not create duplicate child or coordinator tasks.
- [ ] Content/customer-care work retains owner approval gate.
- [ ] No external action, customer contact, price/finance change, deletion, Secrets modification, or sensitive customer-data access occurs.
