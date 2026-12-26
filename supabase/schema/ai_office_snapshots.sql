-- 美瑀SPA AI辦公室 Phase 1
-- 新增私有雲端快照表；不改動既有任務、客戶同步或體質評估資料。
create table if not exists ai_ops.office_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  revision bigint not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now()
);

alter table ai_ops.office_snapshots enable row level security;
revoke all on ai_ops.office_snapshots from anon, authenticated;
grant all on ai_ops.office_snapshots to postgres;

comment on table ai_ops.office_snapshots is
  'Private per-user AI office state snapshots. Access only through the authenticated ai-office-api Edge Function.';