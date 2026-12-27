import postgres from "npm:postgres@3.4.7";

const allowedOrigins = new Set([
  "https://hcy0227.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
]);
const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://hcy0227.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8" },
  });

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const dbUrl = Deno.env.get("SUPABASE_DB_URL");
if (!supabaseUrl || !dbUrl) throw new Error("Supabase environment is not configured");
const publishableMap = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const publishableKey = publishableMap.default ?? Deno.env.get("SUPABASE_ANON_KEY");
if (!publishableKey) throw new Error("Supabase publishable key is not available");
const sql = postgres(dbUrl, { max: 1, prepare: false, idle_timeout: 20 });

async function authenticate(req: Request) {
  const token = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  const response = await fetch(supabaseUrl + "/auth/v1/user", {
    headers: { "Authorization": "Bearer " + token, "apikey": publishableKey },
  });
  if (!response.ok) return null;
  return await response.json();
}


async function officeMember(userId: string) {
  const rows = await sql.unsafe(
    "select role from ai_ops.office_members where user_id = $1::uuid and active = true limit 1",
    [userId],
  );
  return rows[0] ?? null;
}

function rankKnowledgeForMessage(rows: any[], message: string): any[] {
  const stop = new Set(["這個","那個","我要","幫我","請你","可以","現在","之前","目前","如何","怎麼","以及","還有","我們","你們","美瑀","spa"]);
  const terms = (message.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((term: string) => !stop.has(term));
  if (!terms.length) return rows.slice(0, 10);
  return rows.map((row: any, index: number) => {
    const title = String(row.title ?? "").toLowerCase(); const category = String(row.category ?? "").toLowerCase(); const content = String(row.content ?? "").toLowerCase();
    let score = 0; for (const term of terms) { if (title.includes(term)) score += 5; if (category.includes(term)) score += 3; if (content.includes(term)) score += 1; }
    return { row, score, index };
  }).sort((a: any, b: any) => b.score - a.score || a.index - b.index).slice(0, 12).map((item: any) => item.row);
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

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(origin) });
  if (req.method !== "POST") return json({ error: "POST required" }, 405, origin);

  try {
    const user = await authenticate(req);
    if (!user?.id) return json({ error: "請先登入美瑀SPA管理帳號。" }, 401, origin);
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");


    if (action === "gpt_bridge") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以透過 GPT 工作端呼叫 AI Bridge。" }, 403, origin);
      }
      const bridgeAction = String(body.bridge_action ?? "");
      const allowedBridgeActions = new Set([
        "health", "memory_list", "propose_memory", "create_task", "list_tasks", "get_task", "claim_task", "start_task",
        "heartbeat", "add_log", "add_result", "submit_for_review", "gpt_worker_tick",
      ]);
      if (!allowedBridgeActions.has(bridgeAction)) {
        return json({ error: "不允許的 GPT Bridge 操作。" }, 400, origin);
      }
      const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
      const serviceKey = secretMap.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceKey) {
        return json({ error: "伺服器尚未取得 Supabase server secret，GPT Bridge 暫不可用。" }, 503, origin);
      }
      const payload = body.bridge_payload && typeof body.bridge_payload === "object" && !Array.isArray(body.bridge_payload)
        ? { ...body.bridge_payload }
        : {};
      payload.action = bridgeAction;
      if (bridgeAction === "propose_memory") payload.source = "chatgpt";
      const bridgeResponse = await fetch(supabaseUrl + "/functions/v1/beauty-spa-ai-bridge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": serviceKey,
          "x-office-agent": "chatgpt",
        },
        body: JSON.stringify(payload),
      });
      const bridgeData = await bridgeResponse.json().catch(() => ({}));
      return json({
        ok: bridgeResponse.ok,
        bridge_status: bridgeResponse.status,
        bridge_action: bridgeAction,
        agent: "chatgpt",
        auth_mode: "server_to_server",
        result: bridgeData,
      }, bridgeResponse.ok ? 200 : bridgeResponse.status, origin);
    }

    if (["memory_list", "memory_add", "memory_review_proposal", "task_list", "task_review"].includes(action)) {
      const member = await officeMember(String(user.id));
      if (!member) return json({ error: "此帳號尚未加入 AI 辦公室成員名單。" }, 403, origin);
    }

    if (action === "health") {
      const rows = await sql.unsafe("select agent, active, last_used_at from ai_ops.agent_tokens order by agent");
      return json({
        ok: true,
        gptConfigured: Boolean(Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY")),
        gptProvider: (Deno.env.get("AI_API_BASE_URL") ?? "https://api.groq.com/openai/v1").includes("groq.com") ? "Groq" : "OpenAI-compatible",
        gptModel: Deno.env.get("AI_MODEL") ?? "openai/gpt-oss-20b",
        museAgentActive: rows.some((r: any) => r.agent === "muse" && r.active),
        museLastSeenAt: rows.find((r: any) => r.agent === "muse")?.last_used_at ?? null,
      }, 200, origin);
    }



    if (action === "memory_add") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以新增共同記憶。" }, 403, origin);
      }
      const memoryKey = String(body.memory_key ?? "").trim();
      const category = String(body.category ?? "").trim();
      const title = String(body.title ?? "").trim();
      const content = String(body.content ?? "").trim();
      const source = String(body.source ?? "ChatGPT/闆娘手動同步").slice(0, 300);
      if (!/^[a-z0-9][a-z0-9._-]{2,119}$/.test(memoryKey) || !category || category.length > 80 || !title || title.length > 200 || !content || content.length > 12000) {
        return json({ error: "記憶欄位格式不正確；memory_key 僅能使用小寫英數、點、底線及連字號。" }, 400, origin);
      }
      const saved: any = await sql.begin(async (tx: any) => {
        const rows = await tx.unsafe(
          "insert into ai_ops.knowledge (memory_key, category, title, content, source, active, approval_status, visibility, version) values ($1, $2, $3, $4, $5, true, 'approved', 'shared', 1) on conflict (memory_key) where memory_key is not null and active = true do nothing returning *",
          [memoryKey, category, title, content, source],
        );
        if (!rows.length) return { error: "相同 memory_key 已存在，請先檢查現有共同記憶。" };
        await tx.unsafe(
          "insert into ai_ops.knowledge_events (event_type, actor_type, actor_id, memory_key, knowledge_id, after_state) values ('memory_created', 'human', $1, $2, $3::uuid, $4::jsonb)",
          [String(user.id), memoryKey, rows[0].id, JSON.stringify({ category, title, content, version: 1 })],
        );
        return { memory: rows[0] };
      });
      if (saved.error) return json({ error: saved.error }, 409, origin);
      return json({ ok: true, memory: saved.memory }, 201, origin);
    }

    if (action === "memory_list") {
      const [knowledge, proposals] = await Promise.all([
        sql.unsafe("select id, memory_key, category, title, content, source, version, updated_at from ai_ops.knowledge where active = true and approval_status = 'approved' and visibility = 'shared' order by updated_at desc limit 100"),
        sql.unsafe("select id, action, memory_key, category, title, content, source, target_knowledge_id, expected_version, submitted_by, created_at from ai_ops.knowledge_proposals where status = 'pending_approval' order by created_at asc limit 50"),
      ]);
      return json({ ok: true, knowledge, pending_proposals: proposals }, 200, origin);
    }

    if (action === "memory_review_proposal") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以審核共同記憶。" }, 403, origin);
      }
      const proposalId = String(body.proposal_id ?? "");
      const decision = String(body.decision ?? "");
      const note = String(body.note ?? "").slice(0, 1000);
      if (!proposalId || !["approve", "reject"].includes(decision)) {
        return json({ error: "需要 proposal_id 與 approve/reject 決定。" }, 400, origin);
      }
      const outcome: any = await sql.begin(async (tx: any) => {
        const rows = await tx.unsafe("select * from ai_ops.knowledge_proposals where id = $1::uuid for update", [proposalId]);
        if (!rows.length) return { error: "找不到記憶提案。" };
        const proposal = rows[0];
        if (proposal.status !== "pending_approval") return { error: "這筆提案已經審核過。" };
        if (decision === "reject") {
          await tx.unsafe("update ai_ops.knowledge_proposals set status = 'rejected', reviewed_by = $2::uuid, reviewed_at = now(), review_note = $3 where id = $1::uuid", [proposalId, String(user.id), note]);
          await tx.unsafe("insert into ai_ops.knowledge_events (event_type, actor_type, actor_id, memory_key, proposal_id, after_state) values ('proposal_rejected', 'human', $1, $2, $3::uuid, $4::jsonb)", [String(user.id), proposal.memory_key, proposalId, JSON.stringify({ note })]);
          return { rejected: true };
        }
        let memory: any;
        if (proposal.action === "create") {
          const duplicate = await tx.unsafe("select id from ai_ops.knowledge where memory_key = $1 and active = true limit 1", [proposal.memory_key]);
          if (duplicate.length) return { error: "相同 memory_key 已存在，請重新整理記憶後再審核。" };
          const inserted = await tx.unsafe("insert into ai_ops.knowledge (memory_key, category, title, content, source, active, approval_status, visibility, version) values ($1, $2, $3, $4, $5, true, 'approved', 'shared', 1) returning *", [proposal.memory_key, proposal.category, proposal.title, proposal.content, proposal.source]);
          memory = inserted[0];
        } else {
          const currentRows = await tx.unsafe("select * from ai_ops.knowledge where id = $1::uuid for update", [proposal.target_knowledge_id]);
          if (!currentRows.length) return { error: "原記憶已不存在，不能套用更新提案。" };
          const current = currentRows[0];
          if (Number(current.version) !== Number(proposal.expected_version)) return { error: "MEMORY_VERSION_CONFLICT" };
          const updated = await tx.unsafe("update ai_ops.knowledge set category = $2, title = $3, content = $4, source = $5, version = version + 1, updated_at = now() where id = $1::uuid and version = $6 returning *", [proposal.target_knowledge_id, proposal.category, proposal.title, proposal.content, proposal.source, proposal.expected_version]);
          if (!updated.length) return { error: "MEMORY_VERSION_CONFLICT" };
          memory = updated[0];
        }
        await tx.unsafe("insert into ai_ops.knowledge_events (event_type, actor_type, actor_id, memory_key, knowledge_id, proposal_id, before_state, after_state) values ($1, 'human', $2, $3, $4::uuid, $5::uuid, $6::jsonb, $7::jsonb)", [proposal.action === "create" ? "memory_created" : "memory_updated", String(user.id), proposal.memory_key, memory.id, proposalId, proposal.action === "create" ? null : JSON.stringify({ version: proposal.expected_version }), JSON.stringify({ category: memory.category, title: memory.title, content: memory.content, version: memory.version })]);
        await tx.unsafe("update ai_ops.knowledge_proposals set status = 'approved', reviewed_by = $2::uuid, reviewed_at = now(), review_note = $3 where id = $1::uuid", [proposalId, String(user.id), note]);
        return { approved: true, memory };
      });
      if (outcome.error) return json({ error: outcome.error }, outcome.error === "MEMORY_VERSION_CONFLICT" ? 409 : 400, origin);
      return json({ ok: true, ...outcome }, 200, origin);
    }


    if (action === "task_list") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以查看完整任務清單。" }, 403, origin);
      }
      // Tasks are created by agent identities (chatgpt/muse), not auth user UUIDs.
      const rows = await sql.unsafe(
        "select t.*, case when t.status = 'in_progress' and coalesce(t.last_heartbeat_at, t.started_at, t.updated_at) < now() - interval '30 minutes' then 'stale' else t.status end as display_status, exists(select 1 from ai_ops.results r where r.task_id = t.id) as has_result from ai_ops.tasks t order by t.updated_at desc limit 100",
      );
      return json({ ok: true, tasks: rows }, 200, origin);
    }

    if (action === "work_logs") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以查看工作紀錄。" }, 403, origin);
      }
      const rows = await sql.unsafe(
        "select l.id, l.task_id, l.actor, l.event_type, l.message, l.details, l.created_at, t.title as task_title from ai_ops.task_logs l left join ai_ops.tasks t on t.id = l.task_id order by l.created_at desc limit 200",
      );
      const results = await sql.unsafe(
        "select r.id, r.task_id, r.agent as actor, r.result_type as event_type, r.content, r.created_at, t.title as task_title from ai_ops.results r left join ai_ops.tasks t on t.id = r.task_id order by r.created_at desc limit 100",
      );
      return json({ ok: true, logs: rows, results }, 200, origin);
    }

    if (action === "task_review") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以審核任務。" }, 403, origin);
      }
      const taskId = String(body.task_id ?? "");
      const decision = String(body.decision ?? "");
      const note = String(body.note ?? "").slice(0, 2000);
      if (!taskId || !["approve", "rework"].includes(decision)) {
        return json({ error: "需要 task_id 與 approve/rework 決定。" }, 400, origin);
      }
      const rows = await sql.unsafe(
        "select t.*, exists(select 1 from ai_ops.results r where r.task_id = t.id) as has_result from ai_ops.tasks t where t.id = $1::uuid limit 1",
        [taskId],
      );
      if (!rows.length) return json({ error: "找不到任務或沒有權限。" }, 404, origin);
      const task = rows[0];
      if (!["needs_approval", "blocked"].includes(task.status) && !(task.status === "in_progress" && task.has_result)) {
        return json({ error: "此任務目前不是可審核狀態。" }, 409, origin);
      }
      if (decision === "approve" && !task.has_result && (!task.output_payload || Object.keys(task.output_payload).length === 0)) {
        return json({ error: "目前沒有任務成果可核准，請選擇要求補做。" }, 409, origin);
      }
      const expectedStatus = String(task.status);
      const nextStatus = decision === "approve" ? "completed" : "queued";
      const updated = await sql.unsafe(
        "update ai_ops.tasks set status = $2, updated_at = now(), completed_at = case when $2 = 'completed' then now() else null end, reviewed_at = now(), reviewed_by = $3::uuid, review_note = $4, attempts = case when $2 = 'queued' then attempts + 1 else attempts end, last_heartbeat_at = null where id = $1::uuid and status = $5 returning *",
        [taskId, nextStatus, String(user.id), note, expectedStatus],
      );
      if (!updated.length) return json({ error: "任務狀態已變更，請重新整理後再審核。" }, 409, origin);
      await sql.unsafe(
        "insert into ai_ops.task_logs (task_id, actor, event_type, message, details) values ($1::uuid, 'human', $2, $3, $4::jsonb)",
        [taskId, decision === "approve" ? "review_approved" : "review_rework", decision === "approve" ? "闆娘審核通過" : "闆娘要求補做並重新排隊", JSON.stringify({ note })],
      );
      return json({ ok: true, task: updated[0] }, 200, origin);
    }

    if (action === "sync_load") {
      const rows = await sql.unsafe(
        "select payload, revision, updated_at from ai_ops.office_snapshots where user_id = $1::uuid limit 1",
        [user.id],
      );
      return json({ ok: true, snapshot: rows[0] ?? null }, 200, origin);
    }

    if (action === "sync_save") {
      const payload = body.payload;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return json({ error: "同步資料格式不正確。" }, 400, origin);
      }
      const bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
      if (bytes > 5 * 1024 * 1024) return json({ error: "同步資料超過 5 MB，請先檢查是否包含過大的附件或重複內容。" }, 413, origin);
      const baseRevision = Math.max(0, Number(body.base_revision ?? 0));
      let rows: any[] = [];
      if (baseRevision === 0) {
        rows = await sql.unsafe(
          "insert into ai_ops.office_snapshots (user_id, payload, revision, updated_at) values ($1::uuid, $2::jsonb, 1, now()) on conflict (user_id) do nothing returning payload, revision, updated_at",
          [user.id, JSON.stringify(payload)],
        );
      } else {
        rows = await sql.unsafe(
          "update ai_ops.office_snapshots set payload = $2::jsonb, revision = revision + 1, updated_at = now() where user_id = $1::uuid and revision = $3 returning payload, revision, updated_at",
          [user.id, JSON.stringify(payload), baseRevision],
        );
      }
      if (!rows.length) {
        const current = await sql.unsafe(
          "select payload, revision, updated_at from ai_ops.office_snapshots where user_id = $1::uuid limit 1",
          [user.id],
        );
        return json({ ok: true, conflict: true, snapshot: current[0] ?? null }, 200, origin);
      }
      return json({ ok: true, snapshot: rows[0] }, 200, origin);
    }

    if (action === "gpt_chat") {
      const member = await officeMember(String(user.id));
      if (!member || !["owner", "admin"].includes(member.role)) {
        return json({ error: "只有辦公室管理者可以使用具備工作中樞工具的 GPT 對話。" }, 403, origin);
      }
      const apiKey = Deno.env.get("GROQ_API_KEY") ?? Deno.env.get("AI_API_KEY") ?? Deno.env.get("OPENAI_API_KEY");
      if (!apiKey) return json({ error: "尚未設定 AI API Key（GROQ_API_KEY、AI_API_KEY 或既有 OPENAI_API_KEY）。" }, 503, origin);
      const apiBaseUrl = (Deno.env.get("AI_API_BASE_URL") ?? "https://api.groq.com/openai/v1").replace(/\/+$/, "");
      const model = Deno.env.get("AI_MODEL") ?? "openai/gpt-oss-20b";
      const message = String(body.message ?? "").trim();
      if (!message) return json({ error: "訊息不可空白。" }, 400, origin);
      if (message.length > 12000) return json({ error: "單則訊息太長，請分段交辦。" }, 413, origin);

      const knowledgeRows = await sql.unsafe(
        "select category, title, content, updated_at from ai_ops.knowledge where active = true and approval_status = 'approved' and visibility = 'shared' order by updated_at desc limit 100",
      );
      const knowledge = rankKnowledgeForMessage(knowledgeRows, message);
      const context = knowledge.map((k: any) => "【" + k.category + "｜" + k.title + "】\n" + k.content).join("\n\n").slice(0, 8000);
      const instructions =
        "你是美瑀SPA美學的 GPT 企劃與審核夥伴。使用繁體中文，語氣溫柔、清楚、務實，不要官腔或硬銷售。\n" +
        "你服務的是嘉義的美瑀SPA美學。品牌重視親民價格、高回購、專業與質感；社群文案偏高級、奢養、INS感，不要制式促銷口吻。\n" +
        "你的工作不是只回答問題，而是先判斷闆娘真正想達成的結果，再選擇分析、規劃、執行或委派。多步驟工作要拆成可驗收步驟，標示負責角色、交付物、依賴與風險；不需要闆娘逐步教你。\n" +
        "協作規則：GPT 負責需求理解、策略、拆解、派工與成果審核；Muse 負責營運執行、排程與回報。需要 Muse 執行時，建立明確任務，寫清目的、步驟、輸出格式及驗收標準；建立任務不等於工作完成。收到成果後，檢查目標符合度、證據、缺漏與風險，不合格就要求補做或如實回報。\n" +
        "成果誠信：只有看到任務結果或可驗證的工具回傳，才可說已完成；queued/claimed/in_progress 只能回報排隊、已領取或執行中。資料不足時指出缺口並提出最小必要問題；若可安全推進，先完成可做部分。\n" +
        "記憶使用：優先使用本次需求相關的已核准共同記憶；發現長期有效的新決策，可提出記憶提案，但不得自行核准。\n" +
        "權限界線：propose_memory 只建立待審核提案，不得自行核准；不得發布內容、私訊客人、付款、改價、刪除資料或修改 Secrets。不得呼叫 complete_task。\n" +
        "當闆娘明確要求讀取共同記憶、查詢任務清單、建立任務、指派 Muse 或進行工具呼叫驗收時，必須呼叫對應工具，不得聲稱自己沒有權限或無法呼叫工具；這些操作由伺服器端工作中樞代為執行。工具回傳失敗時，逐項回報實際錯誤，不得假稱成功。\n" +
        "美瑀SPA既有知識庫：\n" + (context || "目前知識庫尚無額外資料；請依闆娘提供的內容作答，不要編造服務價格或預約資料。");

      const explicitToolIntent = /(查詢|讀取|查看).{0,24}(共同記憶|任務清單|任務)|建立.{0,16}任務|指派.{0,16}(Muse|毛毛)|自主工具呼叫驗收|工具呼叫驗收|正式審核|審核待辦|執行審核|驗收任務/.test(message);
      const history = Array.isArray(body.history) ? body.history.slice(-4) : [];
      const input: any[] = history
        .filter((m: any) => ["user", "assistant"].includes(m?.role) && typeof m?.content === "string")
        .map((m: any) => ({ role: m.role, content: m.content.slice(0, 1200) }));
      input.push({ role: "user", content: message });

      const toolDefs = [
        { type: "function", name: "bridge_memory_list", description: "讀取已核准的 GPT/Muse 共同記憶。", parameters: { type: "object", properties: {}, additionalProperties: false } },
        { type: "function", name: "bridge_propose_memory", description: "建立共同記憶新增或更新提案；只會進入待審核，不會直接寫入已核准記憶。", parameters: { type: "object", properties: { memory_key: { type: "string" }, category: { type: "string" }, title: { type: "string" }, content: { type: "string" }, request_key: { type: "string" }, proposal_action: { type: "string", enum: ["create", "update"] }, target_knowledge_id: { type: "string" }, expected_version: { type: "integer" } }, required: ["memory_key", "category", "title", "content", "request_key"], additionalProperties: false } },
        { type: "function", name: "bridge_create_task", description: "建立內部工作並指派給 GPT 或 Muse；不會執行對外發布、客戶聯繫或金流操作。", parameters: { type: "object", properties: { title: { type: "string" }, description: { type: "string" }, task_type: { type: "string" }, assigned_agent: { type: "string", enum: ["chatgpt", "muse"] }, priority: { type: "integer" }, input_payload: { type: "object" }, idempotency_key: { type: "string" } }, required: ["title", "idempotency_key"], additionalProperties: false } },
        { type: "function", name: "bridge_list_tasks", description: "讀取 GPT 工作端目前可處理的任務清單。", parameters: { type: "object", properties: { status: { type: "string" }, limit: { type: "integer" } }, additionalProperties: false } },
        { type: "function", name: "bridge_get_task", description: "讀取指定任務、執行紀錄及成果。", parameters: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"], additionalProperties: false } },
        { type: "function", name: "bridge_claim_task", description: "領取指派給 GPT 的 queued 任務。", parameters: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"], additionalProperties: false } },
        { type: "function", name: "bridge_start_task", description: "開始執行已領取且指派給 GPT 的任務。", parameters: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"], additionalProperties: false } },
        { type: "function", name: "bridge_heartbeat", description: "更新 GPT 任務心跳。", parameters: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"], additionalProperties: false } },
        { type: "function", name: "bridge_add_log", description: "為 GPT 負責或建立的任務新增稽核紀錄。", parameters: { type: "object", properties: { task_id: { type: "string" }, message: { type: "string" }, event_type: { type: "string" }, details: { type: "object" } }, required: ["task_id", "message"], additionalProperties: false } },
        { type: "function", name: "bridge_add_result", description: "將 GPT 的工作成果寫入指定任務成果區，不會自動完成任務。", parameters: { type: "object", properties: { task_id: { type: "string" }, content: {}, result_type: { type: "string" }, artifact_url: { type: "string" } }, required: ["task_id", "content"], additionalProperties: false } },
        { type: "function", name: "bridge_submit_for_review", description: "將已有成果的 GPT 任務送交闆娘審核。", parameters: { type: "object", properties: { task_id: { type: "string" }, message: { type: "string" } }, required: ["task_id"], additionalProperties: false } },
        { type: "function", name: "bridge_gpt_worker_tick", description: "執行一輪 GPT 工作引擎：優先審核一筆已提交成果並將正式決策寫回資料庫；若無待審核工作，則處理一筆已排隊的 GPT 專業工作。", parameters: { type: "object", properties: {}, additionalProperties: false } },
      ];
      const activeToolDefs = explicitToolIntent
        ? toolDefs.filter((tool: any) => ["bridge_memory_list", "bridge_list_tasks", "bridge_create_task", "bridge_propose_memory", "bridge_gpt_worker_tick"].includes(tool.name))
        : toolDefs;
      const toolAction: Record<string, string> = {
        bridge_memory_list: "memory_list",
        bridge_propose_memory: "propose_memory",
        bridge_create_task: "create_task",
        bridge_list_tasks: "list_tasks",
        bridge_get_task: "get_task",
        bridge_claim_task: "claim_task",
        bridge_start_task: "start_task",
        bridge_heartbeat: "heartbeat",
        bridge_add_log: "add_log",
        bridge_add_result: "add_result",
        bridge_submit_for_review: "submit_for_review",
        bridge_gpt_worker_tick: "gpt_worker_tick",
      };
      const secretMap = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
      const serviceKey = secretMap.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!serviceKey) return json({ error: "伺服器尚未取得 Supabase server secret，GPT 工具暫不可用。" }, 503, origin);

      const callBridge = async (bridgeAction: string, payload: Record<string, unknown>) => {
        const bridgeResponse = await fetch(supabaseUrl + "/functions/v1/beauty-spa-ai-bridge", {
          method: "POST",
          headers: { "Content-Type": "application/json", "apikey": serviceKey, "x-office-agent": "chatgpt" },
          body: JSON.stringify({ ...payload, action: bridgeAction }),
        });
        const bridgeData = await bridgeResponse.json().catch(() => ({}));
        return { ok: bridgeResponse.ok, status: bridgeResponse.status, data: bridgeData };
      };

      let toolCallsExecuted = 0;
      const maxToolRounds = 4;
      for (let round = 0; round <= maxToolRounds; round++) {
        const openaiResponse = await fetch(apiBaseUrl + "/responses", {
          method: "POST",
          headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            model, instructions, input,
            ...(round === maxToolRounds ? {} : {
              tools: activeToolDefs,
              ...(explicitToolIntent && round === 0 ? { tool_choice: "required", parallel_tool_calls: true } : {}),
            }),
            max_output_tokens: 700,
            reasoning: { effort: "low" },
            store: false,
          }),
        });
        const result = await openaiResponse.json().catch(() => ({}));
        if (!openaiResponse.ok) {
          console.error("Responses API error", openaiResponse.status, result?.error?.code ?? "unknown");
          return json({ error: result?.error?.message ?? ("GPT API 回應失敗（" + openaiResponse.status + "）。") }, 502, origin);
        }
        const calls = (result.output ?? []).filter((item: any) => item?.type === "function_call");
        if (!calls.length) {
          if (explicitToolIntent && round === 0) {
            console.error("GPT required tool call was not produced", { model, response_id: result.id ?? null });
            return json({ error: "模型未產生必要的工作中樞工具呼叫；本次未執行任何任務操作。請檢查模型的工具呼叫相容性後重試。", tool_calls_executed: 0 }, 502, origin);
          }
          const reply = extractOutputText(result);
          if (!reply) return json({ error: "GPT 沒有產生文字回覆，請再試一次。" }, 502, origin);
          return json({ ok: true, reply, model: result.model ?? null, tool_calls_executed: toolCallsExecuted }, 200, origin);
        }
        if (round === maxToolRounds) {
          return json({ error: "GPT 在最後的無工具回合仍要求工具，已停止執行。" }, 502, origin);
        }
        input.push(...(result.output ?? []));
        for (let callIndex = 0; callIndex < calls.length; callIndex++) {
          const call = calls[callIndex];
          if (callIndex >= 6) {
            input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify({ ok: false, error: "每輪最多執行 6 個工具呼叫。" }) });
            continue;
          }
          const bridgeAction = toolAction[String(call.name ?? "")];
          if (!bridgeAction) {
            input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify({ ok: false, error: "Tool not allowed" }) });
            continue;
          }
          let args: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(String(call.arguments ?? "{}"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
          } catch {
            input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify({ ok: false, error: "Invalid tool arguments JSON" }) });
            continue;
          }
          const outcome = await callBridge(bridgeAction, args);
          toolCallsExecuted++;
          console.log("GPT Bridge tool executed", { tool: String(call.name), bridge_action: bridgeAction, ok: outcome.ok, status: outcome.status });
          input.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(outcome) });
        }
      }
      return json({ error: "GPT 工具執行超過安全上限，請縮小任務範圍後重試。" }, 502, origin);
    }

    if (action === "muse_task") {
      const message = String(body.message ?? "").trim();
      if (!message) return json({ error: "訊息不可空白。" }, 400, origin);
      if (message.length > 12000) return json({ error: "單則訊息太長，請分段交辦。" }, 413, origin);
      const activeMuse = await sql.unsafe(
        "select id from ai_ops.agent_tokens where agent = 'muse' and active = true limit 1",
      );
      if (!activeMuse.length) return json({ error: "Muse 尚未啟用工作中樞 Token。" }, 503, origin);
      const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
      const plan = typeof body.plan === "string" ? body.plan.slice(0, 3500) : "";
      const inputPayload = JSON.stringify({ message, history, source: "ai_office_web", plan: plan, collaboration_mode: plan ? "gpt_planned_handoff" : null, plan_version: plan ? 1 : null });
      const rows = await sql.unsafe(
        "insert into ai_ops.tasks (title, description, task_type, assigned_agent, status, priority, input_payload, created_by, idempotency_key) values ($1, $2, 'office_chat', 'muse', 'queued', 3, $3::jsonb, $4, $5) returning *",
        ["闆娘交辦：" + message.slice(0, 110), message, inputPayload, String(user.id), crypto.randomUUID()],
      );
      const task = rows[0];
      await sql.unsafe(
        "insert into ai_ops.task_logs (task_id, actor, event_type, message, details) values ($1::uuid, 'human', 'task_created', '闆娘從 AI 辦公室交辦給 Muse', '{}'::jsonb)",
        [task.id],
      );
      return json({ ok: true, task }, 201, origin);
    }

    if (action === "muse_task_status") {
      const taskId = String(body.task_id ?? "");
      const rows = await sql.unsafe(
        "select * from ai_ops.tasks where id = $1::uuid and created_by = $2 limit 1",
        [taskId, String(user.id)],
      );
      if (!rows.length) return json({ error: "找不到這筆任務或沒有權限。" }, 404, origin);
      const [results, logs] = await Promise.all([
        sql.unsafe("select * from ai_ops.results where task_id = $1::uuid order by created_at desc limit 5", [taskId]),
        sql.unsafe("select * from ai_ops.task_logs where task_id = $1::uuid order by created_at desc limit 10", [taskId]),
      ]);
      return json({ ok: true, task: rows[0], results, logs }, 200, origin);
    }

    return json({ error: "不支援的操作。" }, 400, origin);
  } catch (error) {
    console.error("ai-office-api error", error);
    return json({ error: error instanceof Error ? error.message : "伺服器暫時無法處理。" }, 500, origin);
  }
});