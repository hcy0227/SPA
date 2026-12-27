# AI Office GPT-to-Bridge Gateway

## Why this change exists

The GitHub Pages office UI calls `ai-office-api` with the signed-in owner's Supabase Auth session. The `gpt_chat` action calls the configured OpenAI-compatible provider (currently Groq by default). Before this change, there was no authenticated server-side route from that office backend to `beauty-spa-ai-bridge`.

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

Allowed `bridge_action` values: `health`, `memory_list`, `propose_memory`, `claim_task`, `start_task`, `heartbeat`, `add_log`, `add_result`, `submit_for_review`.

The frontend adds a **GPT驗收** control. This is a deterministic, owner-triggered acceptance runner (not an LLM-initiated function-call loop); it runs the fixed Phase 2 acceptance sequence for task `dd00fbc2-3331-4862-8cfc-2d007d5a5b11`, using the fixed idempotency key `phase2-acceptance-20261227`. It records the result with `add_result` and intentionally does not call `complete_task` or approve the memory proposal.

## Security boundaries

- No token or Supabase server secret is added to browser code or the repository.
- No Supabase Secrets are created, replaced, or modified by this PR.
- The original per-agent Bearer-token authentication remains available for Muse and external ChatGPT Action clients.
- The server gateway is only callable by an authenticated office owner/admin.
- Only the allowlisted agent operations are forwarded; callers cannot select another agent identity through the request body.
- Memory proposals remain pending until a human owner approves them.
- This server-to-server path is auditable as agent `chatgpt`, but it is **not** a use of the old `chatgpt` Bearer token. Therefore it must not be expected to update that token's `last_used_at`. The Bridge health response identifies `auth_mode: server_to_server`.

## Deployment and verification

This PR changes source only. Do not merge/deploy automatically. After review and merge, deploy the updated `ai-office-api` and `beauty-spa-ai-bridge` Edge Functions, then sign into the office website and click **GPT驗收**. Confirm:
- health returns HTTP 200, `agent=chatgpt`, `auth_mode=server_to_server`;
- memory_list returns the current shared memory list;
- the assigned acceptance task is claimed and started;
- the proposal appears in pending approvals with `submitted_by=chatgpt`;
- the task result contains actual response statuses and proposal id;
- the task remains reviewable and is not auto-completed.

If the intended acceptance criterion specifically requires the legacy `chatgpt` Bearer token's `last_used_at` to change, that is a different authentication path and requires the raw token to be provisioned securely to the backend. Its SHA-256 hash in the database cannot be reversed.
