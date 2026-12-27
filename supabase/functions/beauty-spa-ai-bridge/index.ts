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
const json = (value: unknown) => sql.json(value as any);
const BRIDGE_VERSION = "2026-12-27-office-phase4-review-lock-1";

const SPECIALIST_PROFILES: Record<string, { name: string; instructions: string }> = {
  marketing_strategy: {
    name: "行銷策略師",
    instructions: "你是美瑀SPA美學的行銷策略專業工作者。負責受眾洞察、在地品牌定位、活動企劃方向、內容主題與成效假設。只產出內部策略與可供闆娘確認的建議，不得自行發布、投放廣告、承諾折扣或修改價格。"
  },
  content_editor: {
    name: "品牌內容編輯",
    instructions: "你是美瑀SPA美學的品牌內容編輯。負責撰寫社群貼文、限動、短影音腳本、內容日曆與文案版本。可以完成草稿，但不得發布、排程發布、回覆留言或私訊客戶；所有對外內容均標記需闆娘核准。每篇 Threads 正文需 80–140 個中文字，至少 4 句，不含主題與互動提問計算；不得使用醫療診斷式表述，不得捏造人物、顧客經歷或促銷活動，不得補寫來源未提供的產品成分、功效、使用步驟或服務制度；改用一般保養觀念、工作室日常、顧客期待與偏好溝通等中性內容。"
  },
  customer_experience: {
    name: "顧客體驗設計師",
    instructions: "你是美瑀SPA美學的顧客體驗設計師。只設計不含個人資料的通用服務流程、關懷話術範本、預約體驗 SOP 與常見問題。不得讀取、推測或處理可識別客戶的敏感資料，也不得實際傳送訊息。不得自行補充任何未經提供的營運細節或把建議寫成現行制度；所有未知的時間、管道、人員、資料欄位、流程、商業條件與管理標準，一律使用「待闆娘確認」標記。不得要求顧客提供個人或健康資訊。只產出通用流程範本，不得描述成目前工作室已採用的制度。"
  },
  operations_analyst: {
    name: "營運分析師",
    instructions: "你是美瑀SPA美學的營運分析師。負責內部流程盤點、工作量分析、排程改善、非敏感營運指標解讀與 SOP。不得執行金流、付款、刪除資料、修改價格或更動客戶資料。"
  },
  brand_guardian: {
    name: "品牌品質管理師",
    instructions: "你是美瑀SPA美學的品牌品質管理師。負責檢查品牌名稱、語氣一致性、服務描述清晰度、文案風險與品質標準。正式品牌名稱必須使用「美瑀SPA美學」。不得自行對外發布或更動服務價格。"
  }
};


const GPT_JSON_SCHEMAS: Record<string, any> = {
  gpt_review: {
    type: "object",
    properties: {
      decision: { type: "string", enum: ["approve", "rework", "blocked"] },
      note: { type: "string" },
      improvements: { type: "array", items: { type: "string" } }
    },
    required: ["decision", "note", "improvements"],
    additionalProperties: false
  },
  gpt_plan: {
    type: "object",
    properties: {
      plan: { type: "string" },
      specialist_tasks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            role: { type: "string", enum: ["marketing_strategy", "content_editor", "customer_experience", "operations_analyst", "brand_guardian"] },
            title: { type: "string" },
            description: { type: "string" },
            requires_owner_approval: { type: "boolean" }
          },
          required: ["role", "title", "description", "requires_owner_approval"],
          additionalProperties: false
        }
      },
      muse_task: {
        type: "object",
        properties: { title: { type: "string" }, description: { type: "string" } },
        required: ["title", "description"],
        additionalProperties: false
      }
    },
    required: ["plan", "specialist_tasks", "muse_task"],
    additionalProperties: false
  },
  specialist_deliverable: {
    type: "object",
    properties: {
      deliverable: { type: "string", minLength: 300 },
      evidence: { type: "array", items: { type: "string" } },
      limitations: { type: "array", items: { type: "string" } },
      owner_approval_required: { type: "boolean" },
      next_steps: { type: "array", items: { type: "string" } }
    },
    required: ["deliverable", "evidence", "limitations", "owner_approval_required", "next_steps"],
    additionalProperties: false
  }
};

function specialistProfile(role: unknown) {
  const key = String(role ?? "");
  return Object.prototype.hasOwnProperty.call(SPECIALIST_PROFILES, key)
    ? { key, ...SPECIALIST_PROFILES[key] }
    : null;
}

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
  const cleaned = text.replace(/^\uFEFF/, "").trim()
    .replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/, "").trim();
  try { return JSON.parse(cleaned); } catch (directError) {
    const start = cleaned.indexOf("{");
    if (start < 0) throw directError;
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
        continue;
      }
      if (ch === '"') quoted = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return JSON.parse(cleaned.slice(start, i + 1));
      }
    }
    throw new Error("JSON object is incomplete or malformed: " + (directError instanceof Error ? directError.message : "parse error"));
  }
}
async function callGptJsonModel(instructions: string, input: string, schemaName: string) {
  const apiKey = Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) throw new Error("GPT model API key is not configured");
  const apiBaseUrl = (Deno.env.get("AI_API_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const modelName = Deno.env.get("AI_MODEL") ?? "openai/gpt-oss-20b";
  let lastError = "unknown JSON parse error";
  for (let attempt = 1; attempt <= 2; attempt++) {
    const repairInstruction = attempt === 1 ? "" :
      "\n\nJSON 格式修正重試：上一輪輸出無法解析（" + lastError.slice(0, 300) +
      "）。請重新完成相同工作，只輸出一個完整合法的 JSON 物件，不要 Markdown 或前後說明，確保所有字串正確跳脫且欄位完整。";
    const response = await fetch(apiBaseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelName,
        messages: [
          { role: "system", content: instructions + repairInstruction + "\n請只輸出合法 JSON。" },
          { role: "user", content: input }
        ],
        response_format: { type: "json_schema", json_schema: { name: schemaName, strict: true, schema: GPT_JSON_SCHEMAS[schemaName] } },
        max_completion_tokens: schemaName === "gpt_plan" ? 3500 : schemaName === "gpt_review" ? 1200 : 2400,
        reasoning_effort: "low",
        temperature: 0.2
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = data?.error?.message ?? data?.error?.code ?? "unknown";
      const failedGeneration = typeof data?.error?.failed_generation === "string" ? data.error.failed_generation.slice(0, 800) : "";
      lastError = String(detail) + (failedGeneration ? " | failed_generation: " + failedGeneration : "");
      if (response.status === 400 && attempt < 2) continue;
      throw new Error("JSON model request failed: " + response.status + " " + detail);
    }
    const text = typeof data?.choices?.[0]?.message?.content === "string"
      ? data.choices[0].message.content.trim() : "";
    if (!text) throw new Error("JSON model returned no text");
    try {
      const parsed = parseModelJson(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON root must be an object");
      return { text, parsed, model: data.model ?? modelName, response_id: data.id ?? null, format_attempts: attempt };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt === 2) break;
    }
  }
  throw new Error("JSON output invalid after 2 model attempts: " + lastError);
}

async function callGptModel(instructions: string, input: string) {
  const apiKey = Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) throw new Error("GPT model API key is not configured");
  const apiBaseUrl = (Deno.env.get("AI_API_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, "");
  const model = Deno.env.get("AI_MODEL") ?? "openai/gpt-oss-20b";
  const response = await fetch(apiBaseUrl + "/responses", {
    method: "POST",
    headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ model, instructions, input, max_output_tokens: 4200, reasoning: { effort: "low" }, store: false }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("GPT model request failed: " + response.status + " " + (data?.error?.code ?? "unknown"));
  const text = extractOutputText(data);
  if (!text) throw new Error("GPT model returned no text");
  return { text, model: data.model ?? model, response_id: data.id ?? null };
}

async function insertLog(taskId: string, actor: string, eventType: string, message: string, details: unknown = {}) {
  const rows = await sql`insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
    values (${taskId}, ${actor}, ${eventType}, ${String(message).slice(0, 4000)}, ${json(details ?? {})}) returning *`;
  return rows[0];
}
async function insertResult(taskId: string, agent: string, content: unknown, resultType = "text") {
  const rows = await sql`insert into ai_ops.results (task_id, agent, result_type, content)
    values (${taskId}, ${agent}, ${resultType}, ${json(content)}) returning *`;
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
            values (${item.id}, 'system', 'stale_sweep', 'No agent heartbeat for 30 minutes; task moved to a reviewable state.', ${json({previous_status:item.status, next_status:nextStatus})})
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
      // Resume blocked Muse coordinators only after every linked specialist task is terminal.
      const readyCoordinators = await sql`
        select t.id from ai_ops.tasks t
        where t.assigned_agent = 'muse' and t.status = 'blocked'
          and t.input_payload->>'workflow' = 'coordinate_specialists'
          and jsonb_typeof(t.input_payload->'specialist_task_ids') = 'array'
          and not exists (
            select 1
            from jsonb_array_elements_text(t.input_payload->'specialist_task_ids') as ids(child_id)
            left join ai_ops.tasks child on child.id = ids.child_id::uuid
            where child.id is null or child.status not in ('completed', 'blocked', 'failed', 'cancelled')
          )
        order by t.updated_at asc limit 5`;
      for (const coordinator of readyCoordinators) {
        const resumed = await sql`update ai_ops.tasks set status = 'queued', updated_at = now(), completed_at = null, last_heartbeat_at = null
          where id = ${coordinator.id} and status = 'blocked' returning id`;
        if (resumed.length) await insertLog(coordinator.id, "chatgpt", "coordination_resumed",
          "All specialist work packages reached terminal states; Muse coordination was re-queued for evidence-based consolidation.",
          { resumed_by: "gpt_worker_tick" });
      }
      // 1) Formal review first: one review per tick, based only on persisted evidence.
      const reviewable = await sql`
        select t.* from ai_ops.tasks t
        where t.status = 'needs_approval'
          and (
            (t.assigned_agent = 'muse' and (t.created_by = 'chatgpt' or t.input_payload->>'requires_gpt_review' = 'true'))
            or (t.assigned_agent = 'chatgpt' and t.input_payload->>'workflow' = 'specialist_work')
          )
          and exists(select 1 from ai_ops.results r where r.task_id = t.id)
          and (
            t.input_payload->>'workflow' is distinct from 'coordinate_specialists'
            or not exists (
              select 1
              from jsonb_array_elements_text(coalesce(t.input_payload->'specialist_task_ids', '[]'::jsonb)) as ids(child_id)
              join ai_ops.tasks child on child.id = ids.child_id::uuid
              where child.status not in ('completed', 'blocked', 'failed', 'cancelled')
            )
          )
        order by t.updated_at asc limit 1`;
      if (reviewable.length) {
        const candidate = reviewable[0];
        // Reserve the review slot before calling the model so overlapping Muse/GPT ticks
        // cannot generate duplicate formal review results for the same task.
        const reserved = await sql`update ai_ops.tasks set status = 'in_progress', updated_at = now(), last_heartbeat_at = now()
          where id = ${candidate.id} and status = 'needs_approval' returning *`;
        if (!reserved.length) return reply({ ok: true, action_taken: "review_conflict", task_id: candidate.id, tick_started_at: tickStartedAt });
        const task = reserved[0];
        await insertLog(task.id, "chatgpt", "gpt_review_started", "GPT 已保留審核工作，正在依正式交付證據判定。", { tick_started_at: tickStartedAt });
        const [logs, results] = await Promise.all([
          sql`select actor, event_type, message, details, created_at from ai_ops.task_logs
            where task_id = ${task.id}
              and created_at >= coalesce((select max(created_at) from ai_ops.task_logs where task_id = ${task.id} and event_type = 'in_progress'), '-infinity'::timestamptz)
            order by created_at`,
          task.input_payload?.workflow === "specialist_work"
            ? sql`select agent, result_type, content, created_at from ai_ops.results
                where task_id = ${task.id} and result_type = 'specialist_deliverable'
                order by created_at desc limit 1`
            : sql`select agent, result_type, content, created_at from ai_ops.results where task_id = ${task.id} order by created_at`,
        ]);
        const childIds = task.input_payload?.workflow === "coordinate_specialists" && Array.isArray(task.input_payload?.specialist_task_ids)
          ? task.input_payload.specialist_task_ids.slice(0, 4) : [];
        const childTasks = childIds.length ? await sql`
          select t.id, t.title, t.status, t.assigned_agent, t.output_payload,
            coalesce((select json_agg(json_build_object('agent', r.agent, 'result_type', r.result_type, 'content', r.content, 'created_at', r.created_at) order by r.created_at)
              from ai_ops.results r where r.task_id = t.id), '[]'::json) as results,
            coalesce((select json_agg(json_build_object('actor', l.actor, 'event_type', l.event_type, 'message', l.message, 'created_at', l.created_at) order by l.created_at)
              from ai_ops.task_logs l where l.task_id = t.id), '[]'::json) as logs
          from ai_ops.tasks t where t.id = any(${childIds}::uuid[]) order by t.created_at
        ` : [];
        const evidence = JSON.stringify({ task: { id: task.id, title: task.title, description: task.description, task_type: task.task_type, input_payload: task.input_payload, created_at: task.created_at, started_at: task.started_at }, logs, results, specialist_children: childTasks }).slice(0, 12000);
        let model: any;
        try {
          model = await callGptJsonModel(
            "你是美瑀SPA美學 AI 辦公室的 GPT 正式審核者。只依原始任務、專業角色、當前執行回合的 log 與最新正式 specialist_deliverable 審核；歷史人工草稿、舊版失敗結果不可當成當前交付。不可假設未記錄的工作已完成。若成果只是社群文案、活動企劃或關懷話術草稿，可核准其內部交付，但必須在審核紀錄明確保留「對外發布/傳送前需闆娘核准」；不得把草稿描述成已發布或已傳送。涉及實際客戶敏感資料、金流、付款、價格變更、刪除或 Secrets 修改的執行要求，一律 blocked。成果符合驗收標準且證據完整才 approve；可補做則 rework。只輸出 JSON：{\"decision\":\"approve|rework|blocked\",\"note\":\"繁體中文審核結論\",\"improvements\":[\"改善建議\"]}",
            evidence,
            "gpt_review",
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "GPT review model failed";
          const prior = await sql`select count(*)::int as count from ai_ops.task_logs where task_id = ${task.id} and event_type = 'review_retry_scheduled'`;
          const reviewAttempt = Number((prior[0] as any)?.count ?? 0) + 1;
          const shouldRetryReview = reviewAttempt <= 3;
          const retryStatus = shouldRetryReview ? "needs_approval" : "blocked";
          await sql`update ai_ops.tasks set status = ${retryStatus}, updated_at = now(), last_heartbeat_at = null
            where id = ${task.id} and status = 'in_progress'`;
          await insertLog(task.id, "chatgpt", shouldRetryReview ? "review_retry_scheduled" : "blocked", message,
            { review_attempt: reviewAttempt, max_review_attempts: 3, next_status: shouldRetryReview ? "needs_approval" : "blocked" });
          return reply({ ok: false, action_taken: shouldRetryReview ? "gpt_review_retry_scheduled" : "gpt_review_blocked",
            task_id: task.id, error: message, review_attempt: reviewAttempt, max_review_attempts: 3 });
        }
        const parsed = model.parsed;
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
          where id = ${task.id} and status = 'in_progress' returning *`;
        if (!updated.length) return reply({ ok: true, action_taken: "review_conflict", task_id: task.id, tick_started_at: tickStartedAt });
        await insertLog(task.id, "chatgpt", "gpt_review", note, { decision, improvements, result_id: result.id, model: model.model, response_id: model.response_id });
        return reply({ ok: true, action_taken: "gpt_review", task: updated[0], review, review_result_id: result.id, tick_started_at: tickStartedAt });
      }
      // 2) Otherwise claim one queued GPT planning/general task.
      const queued = await sql`select * from ai_ops.tasks where assigned_agent = 'chatgpt' and status = 'queued'
          and (
            input_payload->>'auto_worker' = 'true'
            or input_payload->>'workflow' in ('plan_task', 'acceptance_plan', 'specialist_work')
            or (jsonb_typeof(input_payload) = 'string' and (input_payload#>>'{}') like '%"auto_worker":true%')
            or (jsonb_typeof(input_payload) = 'string' and (input_payload#>>'{}') like '%"workflow":"acceptance_plan"%')
            or (jsonb_typeof(input_payload) = 'string' and (input_payload#>>'{}') like '%"workflow":"specialist_work"%')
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
          const model = await callGptJsonModel(
            "你是美瑀SPA美學 AI 辦公室的 GPT 總規劃師。將清楚的營運執行需求拆成 1 至 4 個可驗收的專業工作包，並安排 Muse 擔任營運協調者。可用專業角色只有：marketing_strategy、content_editor、customer_experience、operations_analyst、brand_guardian。每個工作包都必須有明確交付物、完成標準與限制。所有工作僅限內部研究、分析、SOP、企劃與草稿；不得執行公開發布、廣告投放、客戶聯繫/私訊/回覆、金流、價格變更、刪除資料或讀取敏感客戶資料。若需求涉及上述事項，只能產出待闆娘核准的草稿或風險說明，並在 requires_owner_approval=true 標記。輸出純 JSON：{\"plan\":\"總體目標與分工\",\"specialist_tasks\":[{\"role\":\"五種角色之一\",\"title\":\"工作標題\",\"description\":\"工作說明、輸入、交付物、驗收標準與禁止事項\",\"requires_owner_approval\":false}],\"muse_task\":{\"title\":\"營運協調任務標題\",\"description\":\"Muse 如何追蹤各專業工作包、彙整成果與回報\"}}",
            JSON.stringify({ title: task.title, description: task.description, input_payload: payload }).slice(0, 12000),
            "gpt_plan",
          );
          const parsed = model.parsed;
          const rawSpecialists = Array.isArray(parsed.specialist_tasks) ? parsed.specialist_tasks.slice(0, 4) : [];
          const specialistSpecs = rawSpecialists.map((spec: any) => ({
            role: specialistProfile(spec?.role)?.key ?? "",
            title: String(spec?.title ?? "").trim().slice(0, 200),
            description: String(spec?.description ?? "").trim().slice(0, 8000),
            requires_owner_approval: spec?.requires_owner_approval === true,
          })).filter((spec: any) => spec.role && spec.title && spec.description);
          const createdChildren: any[] = [];
          for (let index = 0; index < specialistSpecs.length; index++) {
            const spec = specialistSpecs[index];
            const childKey = String(payload.child_idempotency_key ?? ("gpt-plan-" + task.id)).slice(0, 120) + "-specialist-" + index;
            let childRows = await sql`select * from ai_ops.tasks where idempotency_key = ${childKey} limit 1`;
            const duplicate = childRows.length > 0;
            if (!duplicate) {
              const childPayload = {
                workflow: "specialist_work",
                specialist_role: spec.role,
                parent_task_id: task.id,
                requires_gpt_review: true,
                requires_owner_approval: spec.requires_owner_approval,
                owner_approval_gate: spec.requires_owner_approval ? "闆娘核准後才可對外使用" : null,
                work_scope: "internal_only",
                source_context: {
                  parent_task_title: task.title,
                  parent_task_description: String(task.description ?? "").slice(0, 5000)
                },
                output_contract: ["deliverable", "evidence", "limitations", "owner_approval_required", "next_steps"]
              };
              childRows = await sql`insert into ai_ops.tasks
                (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
                values (${spec.title}, ${spec.description}, 'specialist_work', 'chatgpt', 'queued', ${task.priority},
                  ${json(childPayload)}, 'chatgpt', ${childKey}) returning *`;
              await insertLog(childRows[0].id, "chatgpt", "task_created", "GPT delegated a real model execution to a specialist role", { parent_task_id: task.id, specialist_role: spec.role, specialist_name: specialistProfile(spec.role)?.name });
            }
            createdChildren.push({ id: childRows[0].id, title: childRows[0].title, specialist_role: spec.role, duplicate });
          }
          let coordinator = null;
          if (createdChildren.length) {
            const coordinatorKey = String(payload.child_idempotency_key ?? ("gpt-plan-" + task.id)).slice(0, 130) + "-muse-coordinator";
            let coordinatorRows = await sql`select * from ai_ops.tasks where idempotency_key = ${coordinatorKey} limit 1`;
            const duplicate = coordinatorRows.length > 0;
            if (!duplicate) {
              const coordinatorPayload = {
                workflow: "coordinate_specialists",
                parent_task_id: task.id,
                specialist_task_ids: createdChildren.map((child: any) => child.id),
                requires_gpt_review: true,
                work_scope: "internal_only"
              };
              coordinatorRows = await sql`insert into ai_ops.tasks
                (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
                values (
                  ${String(parsed.muse_task?.title ?? "Muse 專業員工協作追蹤").slice(0, 200)},
                  ${(String(parsed.muse_task?.description ?? "請追蹤下列專業工作包；逐筆使用 get_task 讀取狀態、log 與 result，直到所有子任務完成審核或明確 blocked/failed。彙整已核准成果、阻塞原因及待闆娘核准項目，再提交正式審核。不得提前完成協調任務，不得偽造結果，也不得執行對外發布、客戶聯繫、價格或金流操作。") + "\\n專業工作包 ID：" + createdChildren.map((child: any) => child.id).join(", ")).slice(0, 8000)},
                  'general', 'muse', 'queued', ${task.priority}, ${json(coordinatorPayload)}, 'chatgpt', ${coordinatorKey}
                ) returning *`;
              await insertLog(coordinatorRows[0].id, "chatgpt", "task_created", "Muse coordinator task created for specialist work packages", { parent_task_id: task.id, specialist_task_ids: createdChildren.map((child: any) => child.id) });
            }
            coordinator = { id: coordinatorRows[0].id, duplicate };
          } else {
            // Backward-compatible fallback: retain the legacy single Muse task path if the model did not return valid specialist work packages.
            const childSpec = parsed.muse_task && typeof parsed.muse_task === "object" ? parsed.muse_task : {};
            const childKey = String(payload.child_idempotency_key ?? ("gpt-plan-" + task.id)).slice(0, 160);
            let childRows = await sql`select * from ai_ops.tasks where idempotency_key = ${childKey} limit 1`;
            const duplicate = childRows.length > 0;
            if (!duplicate) {
              childRows = await sql`insert into ai_ops.tasks (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
                values (${String(childSpec.title ?? task.title).slice(0, 200)}, ${String(childSpec.description ?? parsed.plan ?? task.description ?? "").slice(0, 8000)},
                  ${String(childSpec.task_type ?? "general")}, 'muse', 'queued', ${task.priority},
                  ${json({ ...(childSpec.input_payload && typeof childSpec.input_payload === "object" ? childSpec.input_payload : {}), requires_gpt_review: true, parent_task_id: task.id })},
                  'chatgpt', ${childKey}) returning *`;
              await insertLog(childRows[0].id, "chatgpt", "task_created", "GPT planned and queued Muse task", { parent_task_id: task.id });
            }
            createdChildren.push({ id: childRows[0].id, title: childRows[0].title, specialist_role: null, duplicate });
          }
          const planResult = { planner: "chatgpt", plan: String(parsed.plan ?? ""), specialist_tasks: createdChildren, muse_coordinator_task: coordinator, child_task_ids: createdChildren.map((child: any) => child.id), model: model.model, response_id: model.response_id };
          const result = await insertResult(task.id, "chatgpt", planResult, "gpt_plan");
          const completed = await sql`update ai_ops.tasks set status = 'completed', output_payload = ${json(planResult)},
            updated_at = now(), completed_at = now(), last_heartbeat_at = null where id = ${task.id} and status = 'in_progress' returning *`;
          await insertLog(task.id, "chatgpt", "completed", "GPT planning completed and specialist work packages queued", { child_task_ids: createdChildren.map((child: any) => child.id), muse_coordinator_task_id: coordinator?.id ?? null, result_id: result.id });
          return reply({ ok: true, action_taken: "gpt_plan", task: completed[0], specialist_tasks: createdChildren, muse_coordinator_task: coordinator, tick_started_at: tickStartedAt });
        }
        if (payload.workflow === "specialist_work") {
          const profile = specialistProfile(payload.specialist_role);
          if (!profile) throw new Error("Unsupported specialist role; task blocked to prevent unregistered execution");
          const approvedMemoryRows = await sql`select category, title, content from ai_ops.knowledge
            where active = true and approval_status = 'approved' and visibility = 'shared' and category <> 'system_test'
            order by updated_at desc limit 8`;
          const approvedSharedContext = approvedMemoryRows.map((row: any) => ({
            category: row.category, title: row.title, content: String(row.content ?? "").slice(0, 1200)
          }));
          const sourceContext = payload.source_context && typeof payload.source_context === "object" ? payload.source_context : {};
          const compactSourceContext = {
            parent_task_title: String(sourceContext.parent_task_title ?? "").slice(0, 200),
            parent_task_description: String(sourceContext.parent_task_description ?? "").slice(0, 5000)
          };
          const model = await callGptJsonModel(
            profile.instructions + " 你必須只產出完整、具體、可直接內部審閱的交付成果，deliverable 至少 300 個中文字，不可用「完整可交付成果」等佔位文字。只可使用 source_context、任務標題/說明及 approved_shared_context 中明確提供的事實；不得自行推測品牌定位、預算、價格、產品功效、折扣、庫存或客戶案例。若資料不足，明確列為待闆娘補充，不可編造。美瑀SPA美學目前定位為親切、價格合理、重視高 CP 值與回購；月行銷預算約 NT$1,000–3,000（若 source_context 有不同明確值，以 source_context 為準）。evidence 只能引用輸入中的原文依據。不得聲稱已發布或已聯絡客戶。對外內容只能標示為草稿。輸出純 JSON：{\"deliverable\":\"至少 300 字的具體交付成果\",\"evidence\":[\"從來源脈絡逐字引用的依據\"],\"limitations\":[\"限制或未查證事項\"],\"owner_approval_required\":true,\"next_steps\":[\"下一步\"]}",
            JSON.stringify({ specialist: profile.name, title: task.title, description: task.description, source_context: compactSourceContext, approved_shared_context: approvedSharedContext }).slice(0, 8000),
            "specialist_deliverable",
          );
          const parsed = model.parsed;
          const deliverable = String(parsed.deliverable ?? "").trim();
          if (deliverable.length < 300 || !sourceContext.parent_task_description) {
            throw new Error("Specialist deliverable quality invalid: missing source context or deliverable shorter than 300 characters");
          }
          if (profile.key === "content_editor" && (/(進行|完成|安排|提供|包含|會做).{0,6}(肌膚|皮膚)?(評估|檢測|問診|診斷)/.test(deliverable) || /(小林|某位顧客|真實顧客故事|顧客見證|前後對比|抽獎|贈品|挑戰獎勵)/.test(deliverable))) {
            throw new Error("Specialist deliverable quality invalid: content editor output contains unsupported medical/customer-case/promotion claims");
          }
          if (profile.key === "customer_experience" && (/(?:^|[。；\\n])\\s*(?:請|要求|安排|建立|設定|採用|提供|使用|收集|記錄|填寫|我們會|建議|請顧客).{0,20}(個資|姓名|電話|健康|過敏|病史|用藥|營業時間|預約平台|客服人員|折扣|優惠|贈品|付款|表單)/.test(deliverable) || /(NT\\$?\\s*\\d+|\\b\\d{1,2}[:：]\\d{2}\\b|每週[一二三四五六日]|每月\\d+次|每季度)/.test(deliverable))) {
            throw new Error("Specialist deliverable quality invalid: customer experience SOP contains unsupported operational instructions or personal-data collection");
          }
          if (profile.key === "content_editor") {
            const postBodies = [...deliverable.matchAll(/正文[：:]\\s*([\\s\\S]*?)(?=\\n\\s*(?:互動提問|提問)[：:]|$)/g)]
              .map((match) => String(match[1] ?? "").replace(/\\s/g, ""));
            if (postBodies.length !== 4 || postBodies.some((body) => body.length < 80 || body.length > 140)) {
              throw new Error("Specialist deliverable quality invalid: each of 4 Threads正文 must be 80-140 characters");
            }
          }

          const ownerGate = payload.requires_owner_approval === true || parsed.owner_approval_required === true || ["content_editor", "customer_experience"].includes(profile.key);
          const specialistResult = {
            specialist_role: profile.key,
            specialist_name: profile.name,
            deliverable,
            evidence: [
              String(sourceContext.parent_task_description ?? "").slice(0, 1200),
              String(task.description ?? "").slice(0, 1000)
            ].filter(Boolean),
            limitations: Array.isArray(parsed.limitations) ? parsed.limitations.slice(0, 12) : [],
            owner_approval_required: ownerGate,
            owner_approval_note: ownerGate ? "本成果僅供內部審閱；對外發布、傳送或實際套用前必須取得闆娘核准。" : null,
            next_steps: Array.isArray(parsed.next_steps) ? parsed.next_steps.slice(0, 12) : [],
            model: model.model,
            response_id: model.response_id
          };
          const result = await insertResult(task.id, "chatgpt", specialistResult, "specialist_deliverable");
          const updated = await sql`update ai_ops.tasks set status = 'needs_approval', output_payload = ${json(specialistResult)},
            updated_at = now(), completed_at = null, last_heartbeat_at = null where id = ${task.id} and status = 'in_progress' returning *`;
          await insertLog(task.id, "chatgpt", "submitted_for_review", "Specialist role completed a real model execution and submitted its deliverable for GPT review", { specialist_role: profile.key, specialist_name: profile.name, result_id: result.id, owner_approval_required: ownerGate, model: model.model });
          return reply({ ok: true, action_taken: "specialist_deliverable", task: updated[0], result_id: result.id, specialist: profile, owner_approval_required: ownerGate, tick_started_at: tickStartedAt });
        }
        const model = await callGptModel(
          "你是美瑀SPA美學 AI 辦公室的 GPT 工作者。只完成內部分析、規劃或審核文字，不執行對外發布、客戶聯繫、金流、價格變更、刪除或 Secrets 修改。需要闆娘核准時明確標示。輸出繁體中文成果、證據、未完成事項與改善建議。",
          JSON.stringify({ title: task.title, description: task.description, input_payload: payload }).slice(0, 12000),
        );
        const result = await insertResult(task.id, "chatgpt", { content: model.text, model: model.model, response_id: model.response_id }, "gpt_result");
        const needsOwner = payload.requires_owner_approval === true;
        const nextStatus = needsOwner ? "needs_approval" : "completed";
        const updated = await sql`update ai_ops.tasks set status = ${nextStatus}, output_payload = ${json({ reply: model.text })},
          updated_at = now(), completed_at = case when ${nextStatus} = 'completed' then now() else null end, last_heartbeat_at = null
          where id = ${task.id} and status = 'in_progress' returning *`;
        await insertLog(task.id, "chatgpt", needsOwner ? "submitted_for_review" : "completed", needsOwner ? "GPT result submitted for owner review" : "GPT task completed", { result_id: result.id });
        return reply({ ok: true, action_taken: "gpt_task", task: updated[0], result_id: result.id, tick_started_at: tickStartedAt });
      } catch (error) {
        const message = error instanceof Error ? error.message : "GPT worker failed";
        const nextAttempt = Number(task.attempts || 0) + 1;
        const retryable = /JSON output invalid|JSON model request failed: 400|JSON model request failed: 413|Specialist deliverable quality invalid|JSON model request failed: 400 Failed to generate JSON|model request failed: (408|409|425|429|5\d\d)|returned no text|network|timeout|fetch failed/i.test(message);
        const shouldRetry = retryable && nextAttempt < 6;
        const nextStatus = shouldRetry ? "queued" : "blocked";
        await insertLog(task.id, "chatgpt", shouldRetry ? "retry_scheduled" : "blocked", message,
          { attempt: nextAttempt, max_attempts: 6, retryable, next_status: nextStatus });
        const failed = await sql`update ai_ops.tasks set status = ${nextStatus}, updated_at = now(), last_heartbeat_at = null,
          attempts = ${nextAttempt}, completed_at = null
          where id = ${task.id} and status = 'in_progress' returning *`;
        return reply({ ok: false, action_taken: shouldRetry ? "gpt_task_retry_scheduled" : "gpt_task_blocked",
          task: failed.length ? failed[0] : started[0], error: message, retry_attempt: nextAttempt, max_attempts: 6, tick_started_at: tickStartedAt });
      }
    }

    if (action === "create_task") {
      const title = String(body.title ?? "").trim();
      if (!title) return reply({ error: "title is required" }, 400);
      const assigned = body.assigned_agent === "chatgpt" || body.assigned_agent === "muse"
        ? body.assigned_agent : (agent === "chatgpt" ? "muse" : "chatgpt");
      const priority = Math.min(5, Math.max(1, Number(body.priority ?? 3)));
      const input = body.input_payload ?? {};
      if (body.idempotency_key) {
        const existing = await sql`select * from ai_ops.tasks where idempotency_key = ${body.idempotency_key} limit 1`;
        if (existing.length) return reply({ ok: true, task: existing[0], duplicate: true });
      }
      const rows = await sql`
        insert into ai_ops.tasks
          (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key)
        values
          (${title}, ${body.description ?? null}, ${body.task_type ?? "general"}, ${assigned}, 'queued',
           ${priority}, ${json(input)}, ${agent}, ${body.idempotency_key ?? null})
        returning *
      `;
      const task = rows[0];
      await sql`insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${task.id}, ${agent}, 'task_created', 'Task created and queued', ${json({assigned_agent:assigned})})`;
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
      let gptWorkerTick: any = null;
      if (agent === "muse" && body.status === "queued" && Number(body.limit ?? 20) >= 50 && rows.length === 0) {
        const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
        if (supabaseUrl) {
          try {
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            if (bearer) headers.Authorization = "Bearer " + bearer;
            else if (serviceKey) {
              headers.apikey = serviceKey;
              headers["x-office-agent"] = "muse";
            }
            const tickResponse = await fetch(supabaseUrl + "/functions/v1/beauty-spa-ai-bridge", {
              method: "POST",
              headers,
              body: JSON.stringify({ action: "gpt_worker_tick" })
            });
            gptWorkerTick = await tickResponse.json().catch(() => ({ error: "GPT worker tick returned non-JSON" }));
            if (!tickResponse.ok) console.error("Muse prep-triggered GPT worker tick failed", tickResponse.status, gptWorkerTick);
          } catch (tickError) {
            gptWorkerTick = { error: tickError instanceof Error ? tickError.message : "GPT worker tick request failed" };
            console.error("Muse prep-triggered GPT worker tick exception", gptWorkerTick);
          }
        }
      }
      return reply({ ok: true, tasks: rows, gpt_worker_tick: gptWorkerTick });
    }

    if (action === "get_task") {
      const rows = await sql`select * from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length) return reply({ error: "Task not found" }, 404);
      const task = rows[0];
      let taskPayload: any = task.input_payload;
      if (typeof taskPayload === "string") {
        try { taskPayload = JSON.parse(taskPayload); } catch { taskPayload = {}; }
      }
      task.input_payload = taskPayload;
      const museMayTrackSpecialist = agent === "muse" && taskPayload?.workflow === "specialist_work" && taskPayload?.work_scope === "internal_only";
      const linkedParentRows = agent === "muse" ? await sql`
        select 1 from ai_ops.tasks coordinator
        where coordinator.assigned_agent = 'muse'
          and coordinator.input_payload->>'workflow' = 'coordinate_specialists'
          and coordinator.input_payload->>'parent_task_id' = ${task.id}
        limit 1` : [];
      const museMayReadLinkedParent = linkedParentRows.length > 0;
      if (task.assigned_agent !== agent && task.created_by !== agent && !museMayTrackSpecialist && !museMayReadLinkedParent) return reply({ error: "Forbidden" }, 403);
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
      const rows = await sql`select id, assigned_agent, input_payload from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length) return reply({ error: "Task not found" }, 404);
      if (rows[0].assigned_agent !== agent) return reply({ error: "Forbidden" }, 403);
      if (rows[0].input_payload?.requires_gpt_review === true) {
        return reply({ error: "This task requires GPT review; use submit_for_review instead of complete_task" }, 409);
      }
      const output = body.output_payload;
      const updated = await sql`
        update ai_ops.tasks set status = 'completed', output_payload = ${json(output)},
          updated_at = now(), completed_at = now(), last_heartbeat_at = null where id = ${body.task_id} and status in ('claimed', 'in_progress') returning *
      `;
      if (!updated.length) return reply({ error: "Task is not in a completable state" }, 409);
      if (body.record_result !== false) {
        await sql`
          insert into ai_ops.results (task_id, agent, result_type, content, artifact_url)
          values (${body.task_id}, ${agent}, ${body.result_type ?? "text"}, ${json(output)}, ${body.artifact_url ?? null})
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
      const details = body.details ?? {};
      const logs = await sql`
        insert into ai_ops.task_logs (task_id, actor, event_type, message, details)
        values (${body.task_id}, ${agent}, ${body.event_type ?? "note"}, ${String(body.message).slice(0,4000)}, ${json(details)})
        returning *
      `;
      return reply({ ok: true, log: logs[0] }, 201);
    }

    if (action === "add_result") {
      if (!body.task_id || body.content === undefined) return reply({ error: "task_id and content are required" }, 400);
      const rows = await sql`select id, assigned_agent, created_by from ai_ops.tasks where id = ${body.task_id} limit 1`;
      if (!rows.length || (rows[0].assigned_agent !== agent && rows[0].created_by !== agent)) return reply({ error: "Forbidden" }, 403);
      const content = body.content;
      const results = await sql`
        insert into ai_ops.results (task_id, agent, result_type, content, artifact_url)
        values (${body.task_id}, ${agent}, ${body.result_type ?? "text"}, ${json(content)}, ${body.artifact_url ?? null})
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