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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "POST required" }, 405);

  const bearer = (req.headers.get("authorization") ?? "").match(/^Bearer\\s+(.+)$/i)?.[1]?.trim();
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
      return reply({ ok: true, service: "beauty-spa-ai-bridge", agent, auth_mode: authMode, timestamp: new Date().toISOString() });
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

    if (action === "create_task") {
      const title = String(body.title ?? "").trim();
      if (!title) return reply({ error: "title is required" }, 400);
      const assigned = body.assigned_agent === "chatgpt" || body.assigned_agent === "muse"
        ? body.assigned_agent : (agent === "chatgpt" ? "muse" : "chatgpt");
      const priority = Math.min(5, Math.max(1, Number(body.priority ?? 3)));
      const input = JSON.stringify(body.input_payload ?? {});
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
      const rows = body.status
        ? await sql`select * from ai_ops.tasks where assigned_agent = ${agent} and status = ${body.status} order by priority desc, created_at asc limit ${limit}`
        : await sql`select * from ai_ops.tasks where assigned_agent = ${agent} order by priority desc, created_at asc limit ${limit}`;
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
      await sql`
        insert into ai_ops.results (task_id, agent, result_type, content, artifact_url)
        values (${body.task_id}, ${agent}, ${body.result_type ?? "text"}, ${output}::jsonb, ${body.artifact_url ?? null})
      `;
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