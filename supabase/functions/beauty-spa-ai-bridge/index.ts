import postgres from "npm:postgres@3.4.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const hex = (bytes: Uint8Array) =>
  [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

const dbUrl = Deno.env.get("SUPABASE_DB_URL");
if (!dbUrl) throw new Error("SUPABASE_DB_URL is not configured");
const sql = postgres(dbUrl, { max: 1, prepare: false });
const BRIDGE_VERSION = "2026-12-27-office-repair-2";

function extractOutputText(data: any): string {
  const chunks: string[] = [];
  for (const item of data?.output ?? []) {
    if (item?.type !== "message") continue;
    for (const part of item?.content ?? []) {
      if (part?.type === "output_text" && typeof part.text === "string") chunks.push(part.text);
    }
  }
  return chunks.join("\n").trim();
}
function parseModelJson(text: string): any {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}
async function callGptModel(instructions: string, input: string) {
  const apiKey = Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) throw new Error("GPT model API key is not configured");
  const apiBaseUrl = (Deno.env.get("AI_API_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const model = Deno.env.get("AI_MODEL") ?? "openai/gpt-oss-20b";
  const response = await fetch(apiBaseUrl + "/responses", {
    method: "POST",
    headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ model, instructions, input, max_output_tokens: 1200, reasoning: { effort: "low" }, store: false }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("GPT model request failed: " + response.status + " " + (data?.error?.code ?? "unknown"));
  const text = extractOutputText(data);
  if (!text) throw new Error("GPT model returned no text");
  return { text, model: data.model ?? model, response_id: data.id ?? null };
}
async function insertLog(taskId: string, actor: string, eventType: string, message: string, details: unknown = {}) {
  const rows = await sql`insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
    values (${taskId}, ${actor}, ${eventType}, ${String(message).slice(0, 4000)}, ${JSON.stringify(details ?? {})}::jsonb) returning *`;
  return rows[0];
}
async function insertResult(taskId: string, agent: string, content: unknown, resultType = "text") {
  const rows = await sql`insert into ai_ops.results (task_id, agent, result_type, content)
    values (${taskId}, ${agent}, ${resultType}, ${JSON.stringify(content)}::jsonb) returning *`;
  return rows[0];
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "POST required" }, 405);

  const bearer = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  const suppliedServiceKey = req.headers.get("apikey") ?? "";
  const officeAgent = req.headers.get("x-office-agent");
  const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  const serviceKey = secretMap.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const serviceCaller = Boolean(serviceKey && suppliedServiceKey && suppliedServiceKey === serviceKey &&
    (officeAgent === "chatgpt" || officeAgent === "muse"));
  if ((!bearer || bearer.length < 32) && !serviceCaller) return reply({ error: "Unauthorized" }, 401);

  try {
    let agent: "chatgpt" | "muse";
    let authMode: "agent_token" | "server_to_server";
    if (serviceCaller) {
      agent = officeAgent as "chatgpt" | "muse";
      authMode = "server_to_server";
    } else {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bearer!));
      const tokenHash = hex(new Uint8Array(digest));
      const tokenRows = await sql`select id, agent from ai_ops.agent_tokens where token_sha256 = ${tokenHash} and active = true limit 1`;
      if (!tokenRows.length) return reply({ error: "Unauthorized" }, 401);
      const tokenRow = tokenRows[0];
      agent = tokenRow.agent as "chatgpt" | "muse";
      authMode = "agent_token";
      await sql`update ai_ops.agent_tokens set last_used_at = now() where id = ${tokenRow.id}`;
    }

    const body = await req.json().catch(() => ({}));
    const action = body.action;

    if (action === "health") {
      return reply({ ok: true, service: "beauty-spa-ai-bridge", agent, auth_mode: authMode, bridge_version: BRIDGE_VERSION, timestamp: new Date().toISOString() });
    }


    if (action === "memory_list") {
      const rows = await sql`select id, memory_key, category, title, content, source, version, updated_at from ai_ops.knowledge where active = true and approval_status = 'approved' and visibility = 'shared' order by updated_at desc limit 100`;
      return reply({ ok: true, knowledge: rows });
    }

    if (action === "propose_memory") {
      const proposalAction = body.proposal_action === "update" ? "update" : "create";
      const memoryKey = String(body.memory_key ?? "").trim();
      const category = String(body.category ?? "").trim();
      const title = String(body.title ?? "").trim();
      const content = String(body.content ?? "").trim();
      const source = String(body.source ?? agent).slice(0, 300);
      const requestKey = String(body.request_key ?? "").trim();
      if (requestKey.length > 160) return reply({ error: "request_key 太長" }, 400);
      if (!/^[a-z0-9][a-z0-9._-]{2,119}$/.test(memoryKey)) return reply({ error: "memory_key 格式不正確" }, 400);
      if (!category || category.length > 80 || !title || title.length > 200 || !content || content.length > 12000) {
        return reply({ error: "category、title 或 content 格式不正確" }, 400);
      }
      if (proposalAction === "update") {
        if (!body.target_knowledge_id || !Number.isInteger(Number(body.expected_version)) || Number(body.expected_version) < 1) {
          return reply({ error: "更新提案需要 target_knowledge_id 與 expected_version" }, 400);
        }
        const target = await sql`select id, memory_key, version from ai_ops.knowledge where id = ${body.target_knowledge_id} and active = true and approval_status = 'approved'`;
        if (!target.length || target[0].memory_key !== memoryKey || Number(target[0].version) !== Number(body.expected_version)) {
          return reply({ error: "記憶版本已變更，請先重新讀取後再提出更新" }, 409);
        }
      } else {
        const existing = await sql`select id from ai_ops.knowledge where memory_key = ${memoryKey} and active = true limit 1`;
        if (existing.length) return reply({ error: "memory_key 已存在，請改用 update 提案" }, 409);
      }
      const rows = await sql`
        insert into ai_ops.knowledge_proposals
          (action, memory_key, category, title, content, source, target_knowledge_id, expected_version, submitted_by, request_key)
        values
          (${proposalAction}, ${memoryKey}, ${category}, ${title}, ${content}, ${source},
           ${proposalAction === "update" ? body.target_knowledge_id : null},
           ${proposalAction === "update" ? Number(body.expected_version) : null},
           ${agent}, ${requestKey || null})
        on conflict (request_key) do nothing
        returning id, action, memory_key, status, created_at
      `;
      if (!rows.length && requestKey) {
        const existing = await sql`select id, action, memory_key, status, created_at from ai_ops.knowledge_proposals where request_key = ${requestKey} limit 1`;
        return reply({ ok: true, proposal: existing[0], duplicate: true });
      }
      if (!rows.length) return reply({ error: "無法建立記憶提案" }, 409);
      return reply({ ok: true, proposal: rows[0] }, 201);
    }

    if (action === "heartbeat") {
      if (!body.task_id) return reply({ error: "task_id is required" }, 400);
      const rows = await sql`
        update ai_ops.tasks set last_heartbeat_at = now(), updated_at = now()
        where id = ${body.task_id} and assigned_agent = ${agent} and status in ('claimed', 'in_progress')
        returning id, status, last_heartbeat_at
      `;
      if (!rows.length) return reply({ error: "Task unavailable or not assigned to this agent" }, 409);
      return reply({ ok: true, task: rows[0] });
    }

    if (action === "submit_for_review") {
      if (!body.task_id) return reply({ error: "task_id is required" }, 400);
      const resultsExist = await sql`select id from ai_ops.results where task_id = ${body.task_id} limit 1`;
      if (!resultsExist.length) return reply({ error: "Add a task result before submitting for review" }, 409);
      const rows = await sql`
        update ai_ops.tasks set status = 'needs_approval', updated_at = now(), last_heartbeat_at = now()
        where id = ${body.task_id} and assigned_agent = ${agent} and status in ('claimed', 'in_progress')
        returning *
      `;
      if (!rows.length) return reply({ error: "Task unavailable or not assigned to this agent" }, 409);
      await sql`
        insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${body.task_id}, ${agent}, 'submitted_for_review', ${String(body.message ?? "Agent submitted task for review").slice(0, 4000)}, '{}'::jsonb)
      `;
      return reply({ ok: true, task: rows[0] });
    }

    if (action === "sweep_stale_tasks") {
      // The recurring Muse worker is the sole agent permitted to run global stale-task maintenance.
      if (agent !== "muse") return reply({ error: "Only the Muse scheduler may run stale-task maintenance" }, 403);
      const stale = await sql`
        select t.id, t.status, t.assigned_agent,
          exists(select 1 from ai_ops.results r where r.task_id = t.id) as has_result
        from ai_ops.tasks t
        where t.status in ('claimed', 'in_progress')
          and coalesce(t.last_heartbeat_at, t.started_at, t.updated_at) < now() - interval '30 minutes'
          and not exists (
            select 1 from ai_ops.task_logs l
            where l.task_id = t.id and l.created_at > now() - interval '30 minutes'
          )
        order by t.updated_at asc
        limit 100
      `;
      const changed = [];
      for (const item of stale) {
        const nextStatus = item.has_result ? "needs_approval" : "blocked";
        const updated = await sql`
          update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), last_heartbeat_at = null
          where id = ${item.id} and status = ${item.status}
          returning id, status
        `;
        if (updated.length) {
          await sql`
            insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
            values (${item.id}, 'system', 'stale_sweep', 'No agent heartbeat for 30 minutes; task moved to a reviewable state.', ${JSON.stringify({previous_status:item.status, next_status:nextStatus})}::jsonb)
          `;
          changed.push(updated[0]);
        }
      }
      return reply({ ok: true, changed });
    }



    if (action === "reopen_task") {
      if (!body.task_id || !body.message) return reply({ error: "task_id and message are required" }, 400);
      const target = ["queued", "blocked", "needs_approval"].includes(body.target_status) ? body.target_status : "blocked";
      const rows = await sql`
        update ai_ops.tasks set status = ${target}, updated_at = now(), completed_at = null, last_heartbeat_at = null, attempts = attempts + 1
        where id = ${body.task_id} and status = 'completed' returning *`;
      if (!rows.length) return reply({ error: "Only a completed task can be reopened" }, 409);
      await insertResult(body.task_id, agent, { correction: String(body.message), reopened_to: target }, "correction");
      await insertLog(body.task_id, agent, "reopened", String(body.message), { target_status: target });
      return reply({ ok: true, task: rows[0] });
    }

    if (action === "block_task" || action === "fail_task") {
      if (!body.task_id || !body.message) return reply({ error: "task_id and message are required" }, 400);
      const nextStatus = action === "block_task" ? "blocked" : "failed";
      const rows = await sql`
        update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), last_heartbeat_at = null,
          attempts = case when ${nextStatus} = 'failed' then attempts + 1 else attempts end
        where id = ${body.task_id} and assigned_agent = ${agent} and status in ('claimed', 'in_progress')
        returning *`;
      if (!rows.length) return reply({ error: "Task unavailable or not assigned to this agent" }, 409);
      await insertLog(body.task_id, agent, nextStatus, String(body.message), body.details ?? {});
      return reply({ ok: true, task: rows[0] });
    }

    if (action === "review_task") {
      if (agent !== "chatgpt") return reply({ error: "Only GPT may perform formal GPT review" }, 403);
      const decision = String(body.decision ?? "");
      const note = String(body.note ?? "").trim().slice(0, 4000);
      if (!body.task_id || !["approve", "rework", "blocked"].includes(decision) || !note) {
        return reply({ error: "task_id, decision approve/rework/blocked, and note are required" }, 400);
      }
      const found = await sql`select t.*, exists(select 1 from ai_ops.results r where r.task_id = t.id) as has_result
        from ai_ops.tasks t where t.id = ${body.task_id} limit 1`;
      if (!found.length) return reply({ error: "Task not found" }, 404);
      const task = found[0];
      if (task.assigned_agent !== "muse") return reply({ error: "GPT review target must be assigned to Muse" }, 403);
      if (!["needs_approval", "in_progress"].includes(task.status) || !task.has_result) {
        return reply({ error: "Task is not in a reviewable state with a result" }, 409);
      }
      const nextStatus = decision === "approve" ? "completed" : decision === "rework" ? "queued" : "blocked";
      const review = { reviewer: "chatgpt", decision, note, improvements: body.improvements ?? [], reviewed_at: new Date().toISOString() };
      const result = await insertResult(body.task_id, "chatgpt", review, "gpt_review");
      const updated = await sql`
        update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), reviewed_at = now(), review_note = ${note},
          completed_at = case when ${nextStatus} = 'completed' then now() else null end,
          attempts = case when ${nextStatus} = 'queued' then attempts + 1 else attempts end,
          last_heartbeat_at = null
        where id = ${body.task_id} and status = ${task.status} returning *`;
      if (!updated.length) return reply({ error: "Task state changed during review" }, 409);
      await insertLog(body.task_id, "chatgpt", "gpt_review", note, { decision, improvements: body.improvements ?? [], result_id: result.id });
      return reply({ ok: true, task: updated[0], review_result: result });
    }

    if (action === "gpt_worker_tick") {
      if (agent !== "muse" && agent !== "chatgpt") return reply({ error: "Forbidden" }, 403);
      const tickStartedAt = new Date().toISOString();
      // 1) Formal review first: one review per tick, based only on persisted evidence.
      const reviewable = await sql`
        select t.* from ai_ops.tasks t
        where t.assigned_agent = 'muse' and t.status = 'needs_approval'
          and (t.created_by = 'chatgpt' or t.input_payload->>'requires_gpt_review' = 'true')
          and exists(select 1 from ai_ops.results r where r.task_id = t.id)
        order by t.updated_at asc limit 1`;
      if (reviewable.length) {
        const task = reviewable[0];
        const [logs, results] = await Promise.all([
          sql`select actor, event_type, message, details, created_at from ai_ops.task_logs where task_id = ${task.id} order by created_at`,
          sql`select agent, result_type, content, created_at from ai_ops.results where task_id = ${task.id} order by created_at`,
        ]);
        const evidence = JSON.stringify({ task: { id: task.id, title: task.title, description: task.description, task_type: task.task_type, input_payload: task.input_payload, created_at: task.created_at, started_at: task.started_at }, logs, results }).slice(0, 16000);
        const model = await callGptModel(
          "你是美瑀SPA美學 AI 辦公室的 GPT 正式審核者。只依提供的原始任務、log 與 result 證據審核，不可假設未記錄的工作已完成。涉及客戶資料、金流、公開發布、價格變更或需要闆娘核准而證據不足時，decision 必須是 blocked。成果符合驗收標準且證據完整才 approve；可補做則 rework。只輸出 JSON：{\"decision\":\"approve|rework|blocked\",\"note\":\"繁體中文審核結論\",\"improvements\":[\"改善建議\"]}",
          evidence,
        );
        const parsed = parseModelJson(model.text);
        const decision = ["approve", "rework", "blocked"].includes(parsed.decision) ? parsed.decision : "blocked";
        const note = String(parsed.note ?? "GPT 審核未提供完整說明").slice(0, 4000);
        const improvements = Array.isArray(parsed.improvements) ? parsed.improvements.slice(0, 10) : [];
        const nextStatus = decision === "approve" ? "completed" : decision === "rework" ? "queued" : "blocked";
        const review = { reviewer: "chatgpt", decision, note, improvements, model: model.model, response_id: model.response_id, tick_started_at: tickStartedAt };
        const result = await insertResult(task.id, "chatgpt", review, "gpt_review");
        const updated = await sql`
          update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), reviewed_at = now(), review_note = ${note},
            completed_at = case when ${nextStatus} = 'completed' then now() else null end,
            attempts = case when ${nextStatus} = 'queued' then attempts + 1 else attempts end,
            last_heartbeat_at = null
          where id = ${task.id} and status = 'needs_approval' returning *`;
        if (!updated.length) return reply({ ok: true, action_taken: "review_conflict", task_id: task.id, tick_started_at: tickStartedAt });
        await insertLog(task.id, "chatgpt", "gpt_review", note, { decision, improvements, result_id: result.id, model: model.model, response_id: model.response_id });
        return reply({ ok: true, action_taken: "gpt_review", task: updated[0], review, review_result_id: result.id, tick_started_at: tickStartedAt });
      }
      // 2) Otherwise claim one queued GPT planning/general task.
      const queued = await sql`select * from ai_ops.tasks where assigned_agent = 'chatgpt' and status = 'queued'
          and (
            input_payload->>'auto_worker' = 'true'
            or input_payload->>'workflow' in ('plan_task', 'acceptance_plan')
            or (jsonb_typeof(input_payload) = 'string' and (input_payload#>>'{}') like '%"auto_worker":true%')
            or (jsonb_typeof(input_payload) = 'string' and (input_payload#>>'{}') like '%"workflow":"acceptance_plan"%')
          )
        order by priority desc, created_at asc limit 1`;
      if (!queued.length) return reply({ ok: true, action_taken: "no_work", tick_started_at: tickStartedAt });
      const task = queued[0];
      const claimed = await sql`update ai_ops.tasks set status = 'claimed', updated_at = now(), last_heartbeat_at = now()
        where id = ${task.id} and assigned_agent = 'chatgpt' and status = 'queued' returning *`;
      if (!claimed.length) return reply({ ok: true, action_taken: "claim_conflict", task_id: task.id, tick_started_at: tickStartedAt });
      await insertLog(task.id, "chatgpt", "claimed", "Task claimed by GPT worker", { tick_started_at: tickStartedAt });
      const started = await sql`update ai_ops.tasks set status = 'in_progress', updated_at = now(), last_heartbeat_at = now(), started_at = coalesce(started_at, now())
        where id = ${task.id} and assigned_agent = 'chatgpt' and status = 'claimed' returning *`;
      await insertLog(task.id, "chatgpt", "in_progress", "Task started by GPT worker", {});
      let payload: any = task.input_payload && typeof task.input_payload === "object" ? task.input_payload : {};
      if (typeof task.input_payload === "string") { try { payload = JSON.parse(task.input_payload); } catch { payload = {}; } }
      try {
        if (payload.workflow === "plan_task" || payload.workflow === "acceptance_plan") {
          const model = await callGptModel(
            "你是美瑀SPA美學 AI 辦公室的 GPT 規劃者。依任務規格規劃一筆可由 Muse 執行的安全內部任務。不得規劃客戶資料、金流、公開發布、價格變更、刪除資料或修改 Secrets。只輸出 JSON：{\"plan\":\"繁體中文規劃與驗收標準\",\"muse_task\":{\"title\":\"標題\",\"description\":\"完整執行說明與驗收標準\",\"task_type\":\"general\",\"input_payload\":{\"requires_gpt_review\":true}}}",
            JSON.stringify({ title: task.title, description: task.description, input_payload: payload }).slice(0, 12000),
          );
          const parsed = parseModelJson(model.text);
          const childSpec = parsed.muse_task && typeof parsed.muse_task === "object" ? parsed.muse_task : {};
          const childTitle = String(childSpec.title ?? task.title).slice(0, 200);
          const childDescription = String(childSpec.description ?? parsed.plan ?? task.description ?? "").slice(0, 8000);
          const childPayload = { ...(childSpec.input_payload && typeof childSpec.input_payload === "object" ? childSpec.input_payload : {}), requires_gpt_review: true, parent_task_id: task.id, acceptance_run_id: payload.acceptance_run_id ?? null };
          const childKey = String(payload.child_idempotency_key ?? ("gpt-plan-" + task.id)).slice(0, 160);
          let childRows = await sql`select * from ai_ops.tasks where idempotency_key = ${childKey} limit 1`;
          let duplicate = childRows.length > 0;
          if (!duplicate) {
            childRows = await sql`insert into ai_ops.tasks (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
              values (${childTitle}, ${childDescription}, ${String(childSpec.task_type ?? "general")}, 'muse', 'queued', ${task.priority}, ${JSON.stringify(childPayload)}::jsonb, 'chatgpt', ${childKey}) returning *`;
            await insertLog(childRows[0].id, "chatgpt", "task_created", "GPT planned and queued Muse task", { parent_task_id: task.id });
          }
          const child = childRows[0];
          const planResult = { planner: "chatgpt", plan: String(parsed.plan ?? ""), child_task_id: child.id, duplicate, model: model.model, response_id: model.response_id };
          const result = await insertResult(task.id, "chatgpt", planResult, "gpt_plan");
          const completed = await sql`update ai_ops.tasks set status = 'completed', output_payload = ${JSON.stringify(planResult)}::jsonb,
            updated_at = now(), completed_at = now(), last_heartbeat_at = null where id = ${task.id} and status = 'in_progress' returning *`;
          await insertLog(task.id, "chatgpt", "completed", "GPT planning completed and Muse task queued", { child_task_id: child.id, result_id: result.id });
          return reply({ ok: true, action_taken: "gpt_plan", task: completed[0], child_task: child, duplicate, tick_started_at: tickStartedAt });
        }
        const model = await callGptModel(
          "你是美瑀SPA美學 AI 辦公室的 GPT 工作者。只完成內部分析、規劃或審核文字，不執行對外發布、客戶聯繫、金流、價格變更、刪除或 Secrets 修改。需要闆娘核准時明確標示。輸出繁體中文成果、證據、未完成事項與改善建議。",
          JSON.stringify({ title: task.title, description: task.description, input_payload: payload }).slice(0, 12000),
        );
        const result = await insertResult(task.id, "chatgpt", { content: model.text, model: model.model, response_id: model.response_id }, "gpt_result");
        const needsOwner = payload.requires_owner_approval === true;
        const nextStatus = needsOwner ? "needs_approval" : "completed";
        const updated = await sql`update ai_ops.tasks set status = ${nextStatus}, output_payload = ${JSON.stringify({ reply: model.text })}::jsonb,
          updated_at = now(), completed_at = case when ${nextStatus} = 'completed' then now() else null end, last_heartbeat_at = null
          where id = ${task.id} and status = 'in_progress' returning *`;
        await insertLog(task.id, "chatgpt", needsOwner ? "submitted_for_review" : "completed", needsOwner ? "GPT result submitted for owner review" : "GPT task completed", { result_id: result.id });
        return reply({ ok: true, action_taken: "gpt_task", task: updated[0], result_id: result.id, tick_started_at: tickStartedAt });
      } catch (error) {
        const message = error instanceof Error ? error.message : "GPT worker failed";
        await insertLog(task.id, "chatgpt", "blocked", message, {});
        const blocked = await sql`update ai_ops.tasks set status = 'blocked', updated_at = now(), last_heartbeat_at = null, attempts = attempts + 1
          where id = ${task.id} and status = 'in_progress' returning *`;
        return reply({ ok: false, action_taken: "gpt_task_blocked", task: blocked[0] ?? started[0], error: message, tick_started_at: tickStartedAt });
      }
    }

    if (action === "create_task") {
      const title = String(body.title ?? "").trim();
      if (!title) return reply({ error: "title is required" }, 400);
      const assigned = body.assigned_agent === "chatgpt" || body.assigned_agent === "muse"
        ? body.assigned_agent : (agent === "chatgpt" ? "muse" : "chatgpt");
      const priority = Math.min(5, Math.max(1, Number(body.priority ?? 3)));
      const input = JSON.stringify(body.input_payload ?? {});
      if (body.idempotency_key) {
        const existing = await sql`select * from ai_ops.tasks where idempotency_key = ${body.idempotency_key} limit 1`;
        if (existing.length) return reply({ ok: true, task: existing[0], duplicate: true });
      }
      const rows = await sql`
        insert into ai_ops.tasks
          (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
        values
          (${title}, ${body.description ?? null}, ${body.task_type ?? "general"}, ${assigned}, 'queued',
           ${priority}, ${input}::jsonb, ${agent}, ${body.idempotency_key ?? null})
        returning *
      `;
      const task = rows[0];
      await sql`insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${task.id}, ${agent}, 'task_created', 'Task created and queued', ${JSON.stringify({assigned_agent:assigned})}::jsonb)`;
      return reply({ ok: true, task }, 201);
    }

    if (action === "list_tasks") {
      const limit = Math.min(50, Math.max(1, Number(body.limit ?? 20)));
      const rows = await sql`
        select * from ai_ops.tasks
        where assigned_agent = ${agent}
          and (${body.status ?? null}::text is null or status = ${body.status ?? null})
          and (${body.task_type ?? null}::text is null or task_type = ${body.task_type ?? null})
          and (${body.created_by ?? null}::text is null or created_by = ${body.created_by ?? null})
        order by priority desc, created_at asc limit ${limit}`;
      return reply({ ok: true, tasks: rows });
    }

    if (action === "get_task") {
      const rows = await sql`select * from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length) return reply({ error: "Task not found" }, 404);
      const task = rows[0];
      if (task.assigned_agent !== agent && task.created_by !== agent) return reply({ error: "Forbidden" }, 403);
      const [logs, results] = await Promise.all([
        sql`select * from ai_ops.task_logs where task_id = ${task.id} order by created_at`,
        sql`select * from ai_ops.results where task_id = ${task.id} order by created_at`,
      ]);
      return reply({ ok: true, task, logs, results });
    }

    if (action === "claim_task" || action === "start_task") {
      const nextStatus = action === "claim_task" ? "claimed" : "in_progress";
      const allowed = action === "claim_task" ? ["queued"] : ["queued", "claimed"];
      const rows = await sql`
        update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), last_heartbeat_at = now(), started_at = case when ${action} = 'start_task' then coalesce(started_at, now()) else started_at end
        where id = ${body.task_id} and assigned_agent = ${agent} and status = any(${allowed}::text[])
        returning *
      `;
      if (!rows.length) return reply({ error: "Task unavailable or not assigned to this agent" }, 409);
      const task = rows[0];
      await sql`insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${task.id}, ${agent}, ${nextStatus}, ${action === "claim_task" ? "Task claimed" : "Task started"}, '{}'::jsonb)`;
      return reply({ ok: true, task });
    }

    if (action === "complete_task") {
      if (!body.task_id || body.output_payload === undefined) return reply({ error: "task_id and output_payload are required" }, 400);
      const rows = await sql`select id, assigned_agent from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length) return reply({ error: "Task not found" }, 404);
      if (rows[0].assigned_agent !== agent) return reply({ error: "Forbidden" }, 403);
      const output = JSON.stringify(body.output_payload);
      const updated = await sql`
        update ai_ops.tasks set status = 'completed', output_payload = ${output}::jsonb,
          updated_at = now(), completed_at = now(), last_heartbeat_at = null where id = ${body.task_id} and status in ('claimed', 'in_progress') returning *
      `;
      if (!updated.length) return reply({ error: "Task is not in a completable state" }, 409);
      if (body.record_result !== false) {
        await sql`
          insert into ai_ops.results (task_id, agent, result_type, content, artifact_url)
          values (${body.task_id}, ${agent}, ${body.result_type ?? "text"}, ${output}::jsonb, ${body.artifact_url ?? null})
        `;
      }
      await sql`
        insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${body.task_id}, ${agent}, 'completed', ${body.message ?? "Task completed"}, '{}'::jsonb)
      `;
      return reply({ ok: true, task: updated[0] });
    }

    if (action === "add_log") {
      if (!body.task_id || !body.message) return reply({ error: "task_id and message are required" }, 400);
      const rows = await sql`select id, assigned_agent, created_by from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length || (rows[0].assigned_agent !== agent && rows[0].created_by !== agent)) return reply({ error: "Forbidden" }, 403);
      const details = JSON.stringify(body.details ?? {});
      const logs = await sql`
        insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${body.task_id}, ${agent}, ${body.event_type ?? "note"}, ${String(body.message).slice(0,4000)}, ${details}::jsonb)
        returning *
      `;
      return reply({ ok: true, log: logs[0] }, 201);
    }

    if (action === "add_result") {
      if (!body.task_id || body.content === undefined) return reply({ error: "task_id and content are required" }, 400);
      const rows = await sql`select id, assigned_agent, created_by from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length || (rows[0].assigned_agent !== agent && rows[0].created_by !== agent)) return reply({ error: "Forbidden" }, 403);
      const content = JSON.stringify(body.content);
      const results = await sql`
        insert into ai_ops.results (task_id, agent, result_type, content, artifact_url)
        values (${body.task_id}, ${agent}, ${body.result_type ?? "text"}, ${content}::jsonb, ${body.artifact_url ?? null})
        returning *
      `;
      return reply({ ok: true, result: results[0] }, 201);
    }

    return reply({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error(error);
    return reply({ error: error instanceof Error ? error.message : "Unexpected error" }, 500);
  }
});