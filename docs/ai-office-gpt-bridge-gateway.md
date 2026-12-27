# AI Office GPT-to-Bridge Gateway

## Why this change exists

The GitHub Pages office UI calls `ai-office-api` with the signed-in owner's Supabase Auth session. The `gpt_chat` action calls the configured OpenAI-compatible provider (currently Groq by default). The GPT chat now exposes a bounded Responses API function-calling loop: the model can request allowlisted Bridge tools, the server executes them, returns tool outputs to the model, and asks it to produce the final answer.

## New request path

1. Browser calls `ai-office-api` with the user's Supabase Auth JWT.
2. `ai-office-api` verifies the user and requires an active `owner` or `admin` office membership.
3. The backend allowlists the Bridge actions and forwards them to `beauty-spa-ai-bridge` using the Supabase server secret key already injected into the Edge Function runtime. The key is never returned to the browser.
4. The Bridge accepts either its existing per-agent Bearer token (unchanged) or this trusted server-to-server call, where the server identifies the agent with `x-office-agent`.
5. Bridge responses include `auth_mode`. Token-authenticated calls continue updating `ai_ops.agent_tokens.last_used_at`; server-to-server calls do not falsely update that token timestamp.

## Browser API contract

Call the existing `ai-office-api` function with:

```json
{
  "action": "gpt_bridge",
  "bridge_action": "health",
  "bridge_payload": {}
}
```

Allowed `bridge_action` values: `health`, `memory_list`, `propose_memory`, `create_task`, `list_tasks`, `get_task`, `claim_task`, `start_task`, `heartbeat`, `add_log`, `add_result`, `submit_for_review`.

The frontend **GPT驗收** control remains a deterministic, owner-triggered acceptance runner for end-to-end verification; it is separate from the new model-driven tool loop. The chat loop supports shared-memory read/proposal, task list/detail, internal task creation and dispatch to Muse, GPT task claim/start/heartbeat, log/result writes, and submit-for-review. Tool execution is limited to four model/tool rounds and a final no-tools response. The tool allowlist intentionally excludes `complete_task`, memory approval, publishing, customer messaging, payments, price changes, deletion, and Secrets changes.

## Security boundaries

- No token or Supabase server secret is added to browser code or the repository.
- No Supabase Secrets are created, replaced, or modified by this PR.
- The original per-agent Bearer-token authentication remains available for Muse and external ChatGPT Action clients.
- The server gateway is only callable by an authenticated office owner/admin.
- Only the allowlisted agent operations are forwarded; callers cannot select another agent identity through the request body. The chat endpoint requires an active office `owner` or `admin` membership and caps tool execution at four rounds.
- Memory proposals remain pending until a human owner approves them.
- This server-to-server path is auditable as agent `chatgpt`, but it is **not** a use of the old `chatgpt` Bearer token. Therefore it must not be expected to update that token's `last_used_at`. The Bridge health response identifies `auth_mode: server_to_server`.

## Deployment and verification

This PR changes source only. After review and merge, deploy the updated `ai-office-api` and `beauty-spa-ai-bridge` Edge Functions. Verify the GPT chat with prompts that require `memory_list`, `list_tasks`, `create_task` assigned to Muse, and `propose_memory`; verify the fixed **GPT驗收** flow separately. Confirm:
- health returns HTTP 200, `agent=chatgpt`, `auth_mode=server_to_server`;
- memory_list returns the current shared memory list;
- the assigned acceptance task is claimed and started;
- the proposal appears in pending approvals with `submitted_by=chatgpt`;
- the task result contains actual response statuses and proposal id;
- the task remains reviewable and is not auto-completed.

If the intended acceptance criterion specifically requires the legacy `chatgpt` Bearer token's `last_used_at` to change, that is a different authentication path and requires the raw token to be provisioned securely to the backend. Its SHA-256 hash in the database cannot be reversed.
