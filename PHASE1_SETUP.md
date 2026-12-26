# 美瑀SPA AI辦公室 — Phase 1

本階段保留既有 spa_ai.html 外觀與 localStorage 資料，新增安全登入、雲端快照同步、GPT Responses API 對話，以及透過既有 AI Bridge 將任務派給 Muse。

## 已確認的現況

- Supabase 專案已有 ai_ops.tasks、task_logs、results、approvals、knowledge、agent_tokens。
- beauty-spa-ai-bridge 已部署，Muse token 為 active；ChatGPT agent token 目前 inactive。
- 本階段不修改既有 bridge、不刪除或重設既有任務。
- 瀏覽器只使用 Supabase publishable key；OpenAI API Key 僅存 Supabase Edge Function Secrets。

## 部署前需要闆娘完成的一次設定

1. Supabase Dashboard → Edge Functions → Secrets，新增：
   - OPENAI_API_KEY：從 OpenAI API Platform 建立的 API key。
   - 可選 OPENAI_MODEL：預設 gpt-6-luna（成本較低），可改成帳號已開通的模型。
2. Supabase Dashboard → Authentication → URL Configuration：
   - Site URL：https://hcy0227.github.io
   - Redirect URLs 加入：https://hcy0227.github.io/SPA/spa_ai.html
3. 使用已存在的美瑀SPA管理帳號 Email 登入。前端採 Email magic link，不會在此頁建立新帳號。

注意：OpenAI API 用量會依 API 帳號計費，與 ChatGPT 網頁／App 訂閱分開。

## Muse 工作方式

前台把闆娘訊息建立為 ai_ops.tasks 中的 Muse 任務，再由已連線的 Muse Agent 透過 beauty-spa-ai-bridge 認領、執行及回報。前台會等待回報；逾時時任務仍留在雲端佇列，不會遺失。

如果 Muse 沒有回報，先確認 Meta Muse Custom Connector 仍指向：
https://vvsiridpvaovcafmfbvd.supabase.co/functions/v1/beauty-spa-ai-bridge
且使用既有 Muse Agent Token。不要把 Token 貼到 GitHub 或前端程式。

## 雲端資料安全

- 新快照表位於非公開的 ai_ops schema。
- Edge Function 要求有效 Supabase Auth JWT，並以登入者 UUID 隔離快照。
- revision 樂觀鎖避免不同裝置互相覆蓋較新的資料。
- 語音音檔不會上傳雲端；只同步語音訊息文字與其他辦公室狀態。
- 既有 localStorage 內容會與雲端資料合併，不會在首次登入時直接覆蓋。