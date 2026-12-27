-- 美瑀SPA美學 AI Office Phase 2 schema proposal
-- Review/apply only after PR approval. This file is NOT applied to the live project by this PR.
-- Preserve existing ai_ops.knowledge, tasks, results, logs, and office snapshots.

-- Allow only known office members to use the human-facing memory review API.
create table if not exists ai_ops.office_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'admin', 'staff')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Bootstrap the already-established office account(s) from existing private snapshots.
-- No snapshot or user data is deleted or overwritten.
-- Grant initial owner access only to the earliest existing office snapshot account.
-- Additional members must be explicitly added by an existing owner/admin workflow.
insert into ai_ops.office_members (user_id, role)
select user_id, 'owner'
from ai_ops.office_snapshots
order by updated_at asc, user_id asc
limit 1
on conflict (user_id) do nothing;

alter table ai_ops.office_members enable row level security;
revoke all on ai_ops.office_members from public, anon, authenticated;

-- Extend the existing knowledge table in place; existing rows remain approved/shared.
alter table ai_ops.knowledge
  add column if not exists memory_key text,
  add column if not exists version integer not null default 1,
  add column if not exists approval_status text not null default 'approved',
  add column if not exists visibility text not null default 'shared';

do $phase2$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_version_positive' and conrelid = 'ai_ops.knowledge'::regclass) then
    alter table ai_ops.knowledge add constraint knowledge_version_positive check (version >= 1);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'knowledge_approval_status_check' and conrelid = 'ai_ops.knowledge'::regclass) then
    alter table ai_ops.knowledge add constraint knowledge_approval_status_check check (approval_status in ('pending_approval', 'approved', 'rejected'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'knowledge_visibility_check' and conrelid = 'ai_ops.knowledge'::regclass) then
    alter table ai_ops.knowledge add constraint knowledge_visibility_check check (visibility in ('shared', 'private'));
  end if;
end $phase2$;

alter table ai_ops.knowledge enable row level security;
revoke all on ai_ops.knowledge from public, anon, authenticated;

create unique index if not exists knowledge_memory_key_active_uidx
  on ai_ops.knowledge (memory_key)
  where memory_key is not null and active = true;

create index if not exists knowledge_shared_active_updated_idx
  on ai_ops.knowledge (approval_status, visibility, active, updated_at desc);

-- Agent-submitted changes are proposals, never silently written into authoritative memory.
create table if not exists ai_ops.knowledge_proposals (
  id uuid primary key default gen_random_uuid(),
  action text not null check (action in ('create', 'update')),
  memory_key text not null,
  category text not null,
  title text not null check (char_length(title) between 1 and 200),
  content text not null check (char_length(content) between 1 and 12000),
  source text,
  target_knowledge_id uuid references ai_ops.knowledge(id) on delete set null,
  expected_version integer,
  submitted_by text not null check (submitted_by in ('chatgpt', 'muse')),
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'approved', 'rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  request_key text unique,
  created_at timestamptz not null default now(),
  check (
    (action = 'create' and target_knowledge_id is null and expected_version is null)
    or
    (action = 'update' and target_knowledge_id is not null and expected_version is not null and expected_version >= 1)
  )
);

create index if not exists knowledge_proposals_pending_idx
  on ai_ops.knowledge_proposals (status, created_at)
  where status = 'pending_approval';

alter table ai_ops.knowledge_proposals enable row level security;
revoke all on ai_ops.knowledge_proposals from public, anon, authenticated;

-- Append-only audit trail for approved memory changes and rejected proposals.
create table if not exists ai_ops.knowledge_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  actor_type text not null check (actor_type in ('human', 'chatgpt', 'muse', 'system')),
  actor_id text not null,
  memory_key text not null,
  knowledge_id uuid references ai_ops.knowledge(id) on delete set null,
  proposal_id uuid references ai_ops.knowledge_proposals(id) on delete set null,
  before_state jsonb,
  after_state jsonb,
  created_at timestamptz not null default now()
);

create index if not exists knowledge_events_memory_idx
  on ai_ops.knowledge_events (memory_key, created_at desc);

alter table ai_ops.knowledge_events enable row level security;
revoke all on ai_ops.knowledge_events from public, anon, authenticated;

-- Task lifecycle metadata. Existing task statuses and task rows are preserved.
alter table ai_ops.tasks
  add column if not exists last_heartbeat_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users(id) on delete set null,
  add column if not exists review_note text;

create index if not exists tasks_agent_status_heartbeat_idx
  on ai_ops.tasks (assigned_agent, status, last_heartbeat_at);

comment on table ai_ops.knowledge_proposals is
  'Agent-proposed shared-memory changes. An office owner must approve before they become authoritative knowledge.';
comment on table ai_ops.knowledge_events is
  'Append-only audit trail for shared-memory proposal decisions and approved changes.';
comment on column ai_ops.tasks.last_heartbeat_at is
  'Last confirmed agent heartbeat; used to detect stale work without assuming that an old in_progress status means success.';
