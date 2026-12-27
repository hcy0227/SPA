import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("owner API authenticates a user and requires office membership", async () => {
  const api = await read("../supabase/functions/ai-office-api/index.ts");
  assert.match(api, /\/auth\/v1\/user/);
  assert.match(api, /officeMember\(String\(user\.id\)\)/);
  assert.match(api, /只有辦公室管理者可以審核任務/);
});

test("owner task queue includes tasks created by agent identities", async () => {
  const api = await read("../supabase/functions/ai-office-api/index.ts");
  const list = api.match(/if \(action === "task_list"\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  const review = api.match(/if \(action === "task_review"\) \{([\s\S]*?)\n    \}\n\n    if \(action === "sync_load"/)?.[1] ?? "";
  assert.match(list, /只有辦公室管理者可以查看完整任務清單/);
  assert.match(list, /from ai_ops\.tasks t order by t\.updated_at desc limit 100/);
  assert.doesNotMatch(list, /created_by\s*=/);
  assert.match(review, /where t\.id = \$1::uuid limit 1/);
  assert.match(review, /where id = \$1::uuid and status = \$5 returning \*/);
  assert.doesNotMatch(review, /created_by\s*=/);
});

test("agent bridge hashes tokens and restricts global stale sweep to Muse", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(bridge, /token_sha256 = \$\{tokenHash\}/);
  assert.match(bridge, /if \(agent !== "muse"\).*?403/s);
  assert.match(bridge, /assigned_agent = \$\{agent\} and status in \('claimed', 'in_progress'\)/);
});

test("shared-memory migration is additive and approval-gated", async () => {
  const sql = await read("../supabase/schema/ai_office_phase2_shared_memory.sql");
  assert.doesNotMatch(sql, /\b(drop\s+table|truncate\s+table)\b/i);
  assert.match(sql, /add column if not exists memory_key/);
  assert.match(sql, /create table if not exists ai_ops\.knowledge_proposals/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on ai_ops\.knowledge from public, anon, authenticated/);
});

test("office schedule display preserves the latest configured task-poll entry", async () => {
  const schedules = JSON.parse(await read("../spa_schedules.json"));
  const poll = schedules.schedules.find(item => item.id === "beauty-u-spa-office-task-poll");
  assert.ok(poll, "five-minute office task poll entry must be present");
  assert.equal(poll.cadence, "每 5 分鐘");
});

test("browser bundle contains no provider secret values or service-role key literals", async () => {
  const js = await read("../spa_ai_cloud.js");
  assert.doesNotMatch(js, /GROQ_API_KEY\s*=|OPENAI_API_KEY\s*=|SUPABASE_SERVICE_ROLE_KEY\s*=/);
});

test("cloud snapshot accepts the observed payload size and reports sync failures", async () => {
  const api = await read("../supabase/functions/ai-office-api/index.ts");
  const cloud = await read("../spa_ai_cloud.js");
  assert.match(api, /bytes > 5 \* 1024 \* 1024/);
  assert.match(api, /同步資料超過 5 MB/);
  assert.match(cloud, /showToast\('雲端同步失敗：' \+ errorMessage, 7000\)/);
});
