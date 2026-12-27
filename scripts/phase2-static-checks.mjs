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


test("collaborative flow plans before dispatch and skips Muse for ordinary Q&A", async () => {
  const cloud = await read("../spa_ai_cloud.js");
  const flow = cloud.match(/async function sendCollaborativeTeam\([\s\S]*?\n  async function sendToMaomao/)?.[0] ?? "";
  assert.ok(flow, "collaborative flow must exist");
  assert.ok(flow.indexOf("askGptForTeam(") < flow.indexOf("action: 'muse_task'"), "GPT planning must precede Muse dispatch");
  assert.match(flow, /startsWith\('\[NO_DISPATCH\]'\)/);
  assert.match(flow, /GPT 規劃階段失敗[\s\S]*沒有送交 Muse/);
});

test("Muse handoff persists the GPT plan separately in the existing task payload", async () => {
  const api = await read("../supabase/functions/ai-office-api/index.ts");
  const handler = api.match(/if \(action === "muse_task"\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  assert.match(handler, /body\.plan/);
  assert.match(handler, /plan: plan/);
  assert.match(handler, /collaboration_mode: plan \? "gpt_planned_handoff"/);
  assert.match(handler, /plan_version: plan \? 1/);
});

test("GPT review receives Muse evidence and terminal failures are not reported as success", async () => {
  const cloud = await read("../spa_ai_cloud.js");
  const flow = cloud.match(/async function sendCollaborativeTeam\([\s\S]*?\n  async function sendToMaomao/)?.[0] ?? "";
  assert.match(flow, /const terminalStatuses = \['completed','failed','cancelled','needs_approval','blocked'\]/);
  assert.match(flow, /Muse實際成果：[\s\S]*evidence/);
  assert.match(flow, /只有狀態 completed 且證據支持/);
  assert.ok(cloud.includes("result.status === 'completed' && result.hasResult ? 'done' : result.status === 'completed' ? 'unverified'"));
  assert.match(flow, /result\.status === 'needs_approval'/);
  assert.doesNotMatch(flow, /result\.status === 'blocked' && result\.hasResult\)\s*showTaskReview/);
});

test("Muse timeout remains pending and never claims completion", async () => {
  const cloud = await read("../spa_ai_cloud.js");
  const poll = cloud.match(/async function waitMuseResult\([\s\S]*?\n  function interceptChat/)?.[0] ?? "";
  assert.match(poll, /return \{ completed: false, status: latest && latest\.task \? latest\.task\.status : 'unknown' \}/);
  const flow = cloud.match(/async function sendCollaborativeTeam\([\s\S]*?\n  async function sendToMaomao/)?.[0] ?? "";
  assert.match(flow, /目前尚未取得可驗收的最終成果/);
  assert.match(flow, /if \(onStatus\) onStatus\('pending'\)/);
});

test("single-agent GPT and Muse modes remain available", async () => {
  const cloud = await read("../spa_ai_cloud.js");
  assert.match(cloud, /target === 'gpt'[\s\S]*?sendToGpt\(message, history/);
  assert.match(cloud, /sendToMaomao\(message, history/);
});


test("Phase 3 registers real model-backed specialist roles with bounded scopes", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  for (const role of ["marketing_strategy", "content_editor", "customer_experience", "operations_analyst", "brand_guardian"]) {
    assert.ok(bridge.includes(role), "missing role " + role);
  }
  assert.match(bridge, /function specialistProfile\(role: unknown\)/);
  assert.match(bridge, /callGptJsonModel\([\s\S]*?profile\.instructions/);
  assert.match(bridge, /specialist_deliverable/);
  assert.match(bridge, /status = 'needs_approval'/);
});

test("Phase 3 planner creates idempotent specialist work packages and a Muse coordinator", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /specialist_tasks/);
  assert.match(bridge, /workflow: "specialist_work"/);
  assert.match(bridge, /workflow: "coordinate_specialists"/);
  assert.match(bridge, /-specialist-/);
  assert.match(bridge, /-muse-coordinator/);
  assert.match(bridge, /specialist_task_ids/);
});

test("specialist work receives a separate evidence-based GPT review", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /t\.assigned_agent = 'chatgpt' and t\.input_payload->>'workflow' = 'specialist_work'/);
  assert.match(bridge, /insertResult\(task\.id, "chatgpt", review, "gpt_review"\)/);
  assert.match(bridge, /decision === "approve"/);
});

test("customer-facing content and customer-care templates retain owner approval gates", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /\["content_editor", "customer_experience"\]\.includes\(profile\.key\)/);
  assert.match(bridge, /對外發布、傳送或實際套用前必須取得闆娘核准/);
  assert.match(bridge, /不得執行公開發布、廣告投放、客戶聯繫/);
});


test("Muse cannot bypass GPT review on tasks marked requires_gpt_review", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  const complete = bridge.match(/if \(action === "complete_task"\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
  assert.match(complete, /input_payload\?\.requires_gpt_review === true/);
  assert.match(complete, /use submit_for_review instead of complete_task/);
});


test("Phase 3 model JSON parsing tolerates fenced/explanatory output and retries malformed JSON", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /function parseModelJson\(text: string\)/);
  assert.match(bridge, /const start = cleaned\.indexOf\("\{"\)/);
  assert.match(bridge, /async function callGptJsonModel/);
  assert.match(bridge, /attempt <= 2/);
  assert.match(bridge, /JSON output invalid after 2 model attempts/);
  assert.match(bridge, /max_completion_tokens: schemaName === "gpt_plan" \? 3500 : schemaName === "gpt_review" \? 1200 : 2400/);
});

test("Phase 3 transient model/format failures are requeued with a finite retry ceiling", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /const retryable = \/JSON output invalid/);
  assert.match(bridge, /nextAttempt < 6/);
  assert.match(bridge, /shouldRetry \? "queued" : "blocked"/);
  assert.match(bridge, /"retry_scheduled"/);
  assert.match(bridge, /max_attempts: 6/);
});


test("Phase 3 structured JSON calls use provider JSON mode", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  const helper = bridge.match(/async function callGptJsonModel\([\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(helper, /\/chat\/completions/);
  assert.match(helper, /response_format: \{ type: "json_schema"/);
  assert.match(helper, /max_completion_tokens: schemaName === "gpt_plan" \? 3500 : schemaName === "gpt_review" \? 1200 : 2400/);
  assert.match(helper, /choices\?\.\[0\]\?\.message\?\.content/);
});


test("Non-JSON GPT worker path retains Responses API helper", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /async function callGptModel\(instructions: string, input: string\)/);
  assert.match(bridge, /apiBaseUrl \+ "\/responses"/);
});


test("Phase 3 structured outputs enforce strict JSON schemas for planner, specialists and reviewer", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /const GPT_JSON_SCHEMAS/);
  assert.match(bridge, /type: "json_schema", json_schema: \{ name: schemaName, strict: true/);
  for (const schema of ["gpt_review", "gpt_plan", "specialist_deliverable"]) {
    assert.ok(bridge.includes(schema), "missing JSON schema " + schema);
  }
  assert.match(bridge, /callGptJsonModel\([\s\S]*?"gpt_review"/);
  assert.match(bridge, /callGptJsonModel\([\s\S]*?"gpt_plan"/);
  assert.match(bridge, /callGptJsonModel\([\s\S]*?"specialist_deliverable"/);
});

test("Groq structured-generation failures receive bounded retry instead of immediate terminal block", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /JSON model request failed: 400/);
  assert.match(bridge, /nextAttempt < 6/);
  assert.match(bridge, /max_attempts: 6/);
});


test("Specialist JSON payloads remain JSON objects and Muse can read internal specialist tasks", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /json\(childPayload\)/);
  assert.match(bridge, /let taskPayload: any = task\.input_payload/);
  assert.match(bridge, /taskPayload\?\.workflow === "specialist_work"/);
  assert.match(bridge, /workflow":"specialist_work/);
});

test("Blocked Muse coordinators automatically resume after all specialist children become terminal", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.ok(bridge.includes("const readyCoordinators = await sql"));
  assert.ok(bridge.includes("t.input_payload->>'workflow' = 'coordinate_specialists'"));
  assert.ok(bridge.includes("coordination_resumed"));
  assert.ok(bridge.includes("status = 'queued', updated_at = now(), completed_at = null"));
});

test("Muse may read only the parent task linked to its own specialist coordinator", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.ok(bridge.includes("museMayReadLinkedParent"));
  assert.ok(bridge.includes("coordinator.input_payload->>'parent_task_id' = ${task.id}"));
});
test("GPT waits to review Muse coordinator until specialist children are terminal and includes child evidence", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /t\.input_payload->>'workflow' is distinct from 'coordinate_specialists'/);
  assert.match(bridge, /child\.status not in \('completed', 'blocked', 'failed', 'cancelled'\)/);
  assert.match(bridge, /specialist_children: childTasks/);
  assert.match(bridge, /where t\.id = any\(\$\{childIds\}::uuid\[\]\)/);
});


test("Specialist tasks inherit parent business context and enforce substantive grounded deliverables", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /source_context: \{/);
  assert.match(bridge, /parent_task_description: String\(task\.description/);
  assert.match(bridge, /const sourceContext = payload\.source_context/);
  assert.match(bridge, /deliverable\.length < 300/);
  assert.match(bridge, /minLength: 300/);
  assert.match(bridge, /Specialist deliverable quality invalid/);
  assert.match(bridge, /evidence: \[/);
});


test("Content editor blocks unsupported medical language, fictional customer cases and unapproved promotions", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /profile\.key === "content_editor" && \(\/\(進行/);
  assert.ok(bridge.includes("小林|某位顧客|真實顧客故事"));
  assert.match(bridge, /不得使用醫療診斷式表述/);
});


test("Content editor validator catches affirmative unsupported medical actions and fabricated promotional/customer details", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.ok(bridge.includes("(進行|完成|安排|提供|包含|會做)"));
  assert.ok(bridge.includes("(小林|某位顧客|真實顧客故事"));
  assert.match(bridge, /不得使用醫療診斷式表述/);
});


test("Strict JSON schema HTTP 400 responses receive one in-call repair retry", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /failedGeneration = typeof data\?\.error\?\.failed_generation/);
  assert.match(bridge, /response\.status === 400 && attempt < 2/);
  assert.match(bridge, /lastError = String\(detail\)/);
});


test("Specialist model inputs are compact and do not duplicate parent payload", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /parent_task_description: String\(task\.description \?\? ""\)\.slice\(0, 5000\)/);
  assert.match(bridge, /source_context: compactSourceContext/);
  assert.match(bridge, /approved_shared_context: approvedSharedContext \}\)\.slice\(0, 8000\)/);
  assert.match(bridge, /max_completion_tokens: schemaName === "gpt_plan" \? 3500 : schemaName === "gpt_review" \? 1200 : 2400/);
});

test("GPT review token-limit errors are logged and retried without escaping as Bridge 500", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /review_retry_scheduled/);
  assert.match(bridge, /max_review_attempts: 3/);
  assert.match(bridge, /gpt_review_retry_scheduled/);
  assert.match(bridge, /JSON model request failed: 413/);
});


test("Muse 5-minute prep poll triggers GPT worker tick even when Muse has no queued work", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /agent === "muse" && body\.status === "queued" && Number\(body\.limit \?\? 20\) >= 50 && rows\.length === 0/);
  assert.match(bridge, /functions\/v1\/beauty-spa-ai-bridge/);
  assert.match(bridge, /body: JSON\.stringify\(\{ action: "gpt_worker_tick" \}\)/);
  assert.match(bridge, /gpt_worker_tick: gptWorkerTick/);
});


test("Specialist GPT review evaluates only the latest formal specialist deliverable and current-attempt logs", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /event_type = 'in_progress'\), '-infinity'::timestamptz/);
  assert.match(bridge, /task\.input_payload\?\.workflow === "specialist_work"/);
  assert.match(bridge, /result_type = 'specialist_deliverable'[\s\S]*?order by created_at desc limit 1/);
  assert.match(bridge, /歷史人工草稿、舊版失敗結果不可當成當前交付/);
});


test("Content editor enforces four Threads body lengths of 80 to 140 characters", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /const postBodies = \[\.\.\.deliverable\.matchAll/);
  assert.match(bridge, /postBodies\.length !== 4/);
  assert.match(bridge, /body\.length < 80 \|\| body\.length > 140/);
  assert.match(bridge, /each of 4 Threads正文 must be 80-140 characters/);
});


test("Customer experience SOP blocks invented hours, staff, health data, commercial terms and schedules", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /profile\.key === "customer_experience"/);
  assert.match(bridge, /健康問卷\|過敏史\|病史\|用藥/);
  assert.match(bridge, /customer experience SOP contains invented business rules/);
  assert.match(bridge, /不得自行編造營業時間、預約平台、員工\/部門/);
});


test("Customer experience SOP validator catches active instructions, not neutral mentions in warnings", async () => {
  const bridge = await read("../supabase/functions/beauty-spa-ai-bridge/index.ts");
  assert.match(bridge, /profile\.key === "customer_experience" && \(\//);
  assert.match(bridge, /收集\|記錄\|填寫/);
  assert.match(bridge, /customer experience SOP contains unsupported operational instructions/);
  assert.match(bridge, /所有未知的時間、管道、人員、資料欄位/);
});
