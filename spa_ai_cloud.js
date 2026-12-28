/* 美瑀SPA AI辦公室 Phase 1 — Auth、雲端同步、GPT/Muse 聊天 */
(function () {
  'use strict';
  const SUPABASE_URL = 'https://vvsiridpvaovcafmfbvd.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_X1grp4ZPnv4YesF9oYv97Q_JBqBDJAM';
  const API_FUNCTION = 'ai-office-api';
  let sb = null, session = null, revision = 0, syncBusy = false, sendBusy = false;
  let lastSynced = '', syncTimer = null;
  let workLogsErrorShown = '';
  let gptTickBusy = false;
  let selectedAgent = 'all';
  try { const savedTarget = localStorage.getItem('aiOfficeChatTarget'); if (['maomao','gpt','gemini','all'].includes(savedTarget)) selectedAgent = savedTarget; } catch (_) {}

  const css = document.createElement('style');
  css.textContent =
    '#aiCloudDock{position:fixed;z-index:65;top:calc(env(safe-area-inset-top,0px) + 10px);right:12px;display:flex;gap:7px;align-items:center}' +
    '#aiCloudStatus,#aiCloudLogin{border:1px solid #d8c9b5;background:rgba(255,253,248,.96);color:#4a3f35;border-radius:999px;padding:8px 12px;font:600 12px/1.2 system-ui;box-shadow:0 4px 14px #6b59401c;backdrop-filter:blur(12px)}' +
    '#aiCloudStatus{max-width:160px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '#aiCloudOverlay{position:fixed;inset:0;z-index:300;background:#34291f88;display:none;align-items:flex-start;justify-content:center;padding:calc(env(safe-area-inset-top,0px) + 64px) 14px 14px;overflow-y:auto;-webkit-overflow-scrolling:touch}' +
    '#aiCloudCard{width:min(420px,100%);max-height:calc(100dvh - 92px);overflow-y:auto;box-sizing:border-box;background:#fffdf8;border:1px solid #eadfce;border-radius:20px;padding:22px;color:#4a3f35;box-shadow:0 20px 60px #0003;font-family:system-ui}' +
    '#aiCloudCard h3{font-size:18px;margin:0 0 8px}' +
    '#aiCloudCard p{font-size:13px;line-height:1.65;color:#8c7c6c;margin:0 0 14px}' +
    '#aiCloudCode{width:100%;box-sizing:border-box;border:1.5px solid #b8a88f;border-radius:12px;padding:13px 12px;min-height:50px;font-size:16px;background:#fff;color:#171717;margin-top:10px}' +
    '#aiCloudEmail{width:100%;box-sizing:border-box;border:1.5px solid #b8a88f;border-radius:12px;padding:13px 12px;min-height:50px;font-size:16px;background:#fff;color:#171717}' +
    '.aiCloudActions{display:flex;gap:8px;margin-top:12px}' +
    '.aiCloudActions button{flex:1;border:0;border-radius:12px;padding:13px 8px;min-height:50px;background:#171717;color:white;font-weight:800;font-size:14px}' +
    '.aiCloudActions button.secondary{background:#f0e7da;color:#5b4d40}' +
    '#aiCloudHint{font-size:13.5px;line-height:1.6;color:#7c2d12;font-weight:700;margin-top:12px;min-height:22px}' +
    '#aiOfficeTarget{max-width:86px;min-width:74px;border:1px solid #dfd2c2;border-radius:12px;background:#fffdf8;color:#4a3f35;padding:8px 5px;font-size:12px}' +
    '@media(max-width:520px){#aiCloudDock{right:8px;top:calc(env(safe-area-inset-top,0px) + 10px);gap:5px}#aiCloudStatus{max-width:104px;padding:7px 9px;font-size:11px}#aiCloudLogin{padding:7px 9px;font-size:11px}}' +
    '.schedRow{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"title title" "cadence btn";align-items:center;column-gap:10px;row-gap:3px;padding:10px 4px;border-bottom:1px solid #eee3d3;font-size:13px;text-align:left}' +
    '.schedTitle{grid-area:title;min-width:0;text-align:left;line-height:1.5;word-break:keep-all;overflow-wrap:break-word;line-break:strict;text-wrap:balance}' +
    '.schedCadence{grid-area:cadence;text-align:left;color:#66866c;font-weight:700;line-height:1.4;white-space:nowrap}' +
    '.schedRow .schedBtn{grid-area:btn;justify-self:end;width:54px;text-align:center;padding-left:0;padding-right:0}' +
    '.schedBtn{flex:0 0 auto;border:1px solid #d8c9b5;background:#fff;color:#4a3f35;border-radius:999px;padding:5px 12px;font:700 12px system-ui;cursor:pointer}' +
    '.schedBtn.primary{background:#171717;color:#fff;border-color:#171717}' +
    '.schedForm{display:flex;flex-direction:column;gap:9px;padding:8px 4px;font-size:13px;color:#4a3f35}' +
    '.schedForm label{display:block;text-align:left;font-weight:800;font-size:12px;color:#8c7c6c}' +
    '.schedForm input,.schedForm select,.schedForm textarea{text-align:left}' +
    '.schedForm input,.schedForm select,.schedForm textarea{width:100%;box-sizing:border-box;border:1px solid #d9cbb8;border-radius:12px;padding:10px;font-size:15px;background:#fffdf8;color:#4a3f35}' +
    '.schedForm .row{display:flex;gap:8px}.schedForm .row>*{flex:1;min-width:0}' +
    '.schedPending{color:#b45309;font-weight:800;font-size:11.5px}' +
    'body.kb-open #aiCloudDock{display:none}' +
    '@media(max-width:900px){body:not(.collapsed) #aiCloudDock{display:none}}' +
    '#aiCloudToast{position:fixed;z-index:320;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 56px);max-width:min(92vw,420px);background:#66866c;color:#fff;border-radius:999px;padding:10px 18px;font:700 14px/1.4 system-ui;box-shadow:0 8px 24px #0003;text-align:center;display:none}';

  css.textContent +=
    '#chatThread{scroll-behavior:smooth}' +
    '#chatThread .msg .txt{white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;line-height:1.72;text-align:left;max-width:100%;font-kerning:normal}' +
    '#chatThread .msg{max-width:min(88%,760px);min-width:0}' +
    '#chatThread .msg .txt p{margin:0 0 8px}' +
    '#chatThread .msg .txt p:last-child{margin-bottom:0}' +
    '#chatThread .msg .txt ul,#chatThread .msg .txt ol{margin:6px 0 8px;padding-left:1.35em}' +
    '#chatThread .msg .txt li{margin:3px 0}' +
    '#chatThread .msg .txt pre{white-space:pre-wrap;overflow-wrap:anywhere;max-width:100%}' +
    '#chatThread .msg .txt code{overflow-wrap:anywhere}' +
    '#chatThread .msg .txt .taskReviewActions{white-space:normal}';

  document.head.appendChild(css);

  const dock = document.createElement('div');
  dock.id = 'aiCloudDock';
  dock.innerHTML = '<span id="aiCloudStatus">雲端：初始化中</span><button id="aiCloudLogin" type="button">登入同步</button>';
  document.body.appendChild(dock);

  const overlay = document.createElement('div');
  overlay.id = 'aiCloudOverlay';
  overlay.innerHTML =
    '<div id="aiCloudCard" role="dialog" aria-modal="true" aria-labelledby="aiCloudTitle">' +
    '<h3 id="aiCloudTitle">美瑀SPA｜雲端辦公室</h3>' +
    '<p>使用已建立的美瑀SPA管理帳號登入。手機桌面圖示版請這樣登入：輸入信箱寄送登入信後，不要點信裡的連結（點了會開瀏覽器，桌面圖示版還是沒登入）；請長按複製信裡的登入連結，回到桌面圖示版貼到下方欄位，按「在這裡完成驗證」。信裡若有驗證碼，也可以直接輸入驗證碼。</p>' +
    '<input id="aiCloudEmail" type="email" autocomplete="email" placeholder="管理帳號 Email">' +
    '<div class="aiCloudActions"><button id="aiCloudSendLink" type="button">寄送登入信</button><button id="aiCloudClose" class="secondary" type="button">稍後</button></div>' +
    '<input id="aiCloudCode" type="text" autocomplete="one-time-code" placeholder="貼上登入連結，或輸入信裡的驗證碼">' +
    '<div class="aiCloudActions"><button id="aiCloudVerify" type="button">在這裡完成驗證</button></div>' +
    '<div id="aiCloudHint"></div></div>';
  document.body.appendChild(overlay);

  const $ = id => document.getElementById(id);
  function status(text) { $('aiCloudStatus').textContent = text; }
  function hint(text) { $('aiCloudHint').textContent = text; }
  function openLogin() { overlay.style.display = 'flex'; }
  function closeLogin() { overlay.style.display = 'none'; }
  const toast = document.createElement('div');
  toast.id = 'aiCloudToast';
  toast.setAttribute('role', 'status');
  document.body.appendChild(toast);
  let toastTimer = null;
  function showToast(text, ms) {
    toast.textContent = text;
    toast.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.display = 'none'; }, ms || 4500);
  }
  $('aiCloudLogin').addEventListener('click', () => session ? signOut() : openLogin());

  // 排程同步：顯示毛毛這邊的排程名稱與頻率（spa_schedules.json），登入後才載入。
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  let lastSchedules = [];
  const SCHED_PENDING_KEY = 'aiOfficePendingScheduleEdits';
  function loadSchedPending() {
    try { return JSON.parse(localStorage.getItem(SCHED_PENDING_KEY) || '[]'); } catch (_) { return []; }
  }
  function saveSchedPending(list) {
    try { localStorage.setItem(SCHED_PENDING_KEY, JSON.stringify(list.slice(-10))); } catch (_) {}
  }
  async function renderSchedules() {
    const sec = $('sec-schedule');
    if (!sec) return;
    if (!session) {
      sec.innerHTML = '<div class="orgBox"><div class="orgTitle">毛毛的排程</div><div style="padding:10px 4px;font-size:13px;color:#8c7c6c">登入雲端辦公室後，這裡會同步顯示毛毛的排程，也可以編輯修改。</div></div>';
      return;
    }
    sec.innerHTML = '<div class="orgBox"><div class="orgTitle">毛毛的排程</div><div style="padding:10px 4px;font-size:13px;color:#8c7c6c">同步中…</div></div>';
    try {
      const res = await fetch('spa_schedules.json?ts=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      lastSchedules = data.schedules || [];
      // 已同步完成（名稱/頻率/狀態與請求相同）的待處理標記自動清除
      let pending = loadSchedPending();
      pending = pending.filter(p => {
        const cur = lastSchedules.find(s => s.id === p.id);
        return !(cur && cur.title === p.title && cur.cadence === p.cadence && (cur.enabled !== false) === p.enabled);
      });
      saveSchedPending(pending);
      const items = lastSchedules.map((s, i) => {
        const isPending = pending.some(p => p.id === s.id);
        return '<div class="schedRow"><span class="schedTitle">' + escHtml(s.title) +
          (isPending ? '<br><span class="schedPending">已送出，等待毛毛同步</span>' : '') + '</span>' +
          '<span class="schedCadence">' + escHtml(s.cadence) + (s.enabled === false ? '（暫停）' : '') + '</span>' +
          '<button type="button" class="schedBtn" data-sched-edit="' + i + '">編輯</button></div>';
      }).join('');
      sec.innerHTML = '<div class="orgBox"><div class="orgTitle">毛毛的排程</div>' + items +
        '<div style="padding:10px 4px 4px"><button type="button" class="schedBtn primary" id="schedAdd">＋ 新增排程</button></div>' +
        '<div style="padding:6px 4px 2px;font-size:11px;color:#a08b74;line-height:1.6">同步更新：' + escHtml(data.updated_at || '') +
        '。在這裡改完送出後，毛毛約每 5 分鐘檢查一次並同步到真排程，完成會在聊天窗回覆，不是即時秒改。</div></div>';
      sec.querySelectorAll('[data-sched-edit]').forEach(btn => {
        btn.addEventListener('click', () => openScheduleForm(lastSchedules[Number(btn.dataset.schedEdit)]));
      });
      const addBtn = $('schedAdd');
      if (addBtn) addBtn.addEventListener('click', () => openScheduleForm(null));
    } catch (e) {
      sec.innerHTML = '<div class="orgBox"><div class="orgTitle">毛毛的排程</div><div style="padding:10px 4px;font-size:13px;color:#b0552f">排程同步載入失敗，請重新整理再試。</div></div>';
    }
  }

  function parseCadence(cadence) {
    const c = String(cadence || '');
    let m = c.match(/每\s*(\d+)\s*分鐘/);
    if (m) return { type: 'interval', minutes: Number(m[1]), time: '09:00', dow: '一', once: '' };
    m = c.match(/每\s*(\d+)\s*小時/);
    if (m) return { type: 'interval', minutes: Number(m[1]) * 60, time: '09:00', dow: '一', once: '' };
    m = c.match(/每週([一二三四五六日天])\s*(\d{1,2}:\d{2})?/);
    if (m) return { type: 'weekly', minutes: 30, time: m[2] || '09:00', dow: m[1] === '天' ? '日' : m[1], once: '' };
    m = c.match(/(\d{1,2})\/(\d{1,2})\s*(\d{1,2}:\d{2})\s*一次性/);
    if (m) {
      const y = new Date().getFullYear();
      const pad = n => String(n).padStart(2, '0');
      return { type: 'once', minutes: 30, time: '09:00', dow: '一', once: y + '-' + pad(m[1]) + '-' + pad(m[2]) + 'T' + m[3] };
    }
    m = c.match(/每天\s*(\d{1,2}:\d{2})/);
    if (m) return { type: 'daily', minutes: 30, time: m[1], dow: '一', once: '' };
    return { type: 'daily', minutes: 30, time: '09:00', dow: '一', once: '' };
  }
  function buildCadence(type, time, dow, minutes, once) {
    if (type === 'interval') {
      const n = Math.max(1, Number(minutes) || 30);
      return n >= 60 && n % 60 === 0 ? '每 ' + (n / 60) + ' 小時' : '每 ' + n + ' 分鐘';
    }
    if (type === 'weekly') return '每週' + dow + ' ' + time;
    if (type === 'once') {
      const d = new Date(once);
      if (isNaN(d)) return '';
      const pad = n => String(n).padStart(2, '0');
      return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' 一次性';
    }
    return '每天 ' + time;
  }

  function openScheduleForm(item) {
    const sec = $('sec-schedule');
    if (!sec) return;
    if (!session) { openLogin(); hint('請先登入，登入後即可編輯排程並同步給毛毛。'); return; }
    const isNew = !item;
    const p = parseCadence(item ? item.cadence : '每天 09:00');
    sec.innerHTML = '<div class="orgBox"><div class="orgTitle">' + (isNew ? '新增排程' : '編輯排程') + '</div>' +
      '<div class="schedForm">' +
      '<label>名稱</label><input id="sfTitle" type="text" maxlength="60" value="' + escHtml(item ? item.title : '') + '" placeholder="例如：每天提醒檢查庫存">' +
      '<label>頻率類型</label><select id="sfType">' +
      '<option value="daily">每天</option><option value="weekly">每週幾</option>' +
      '<option value="interval">每隔幾分鐘</option><option value="once">一次性日期時間</option></select>' +
      '<div class="row" id="sfTimeRow"><div><label>時間</label><input id="sfTime" type="time" value="' + p.time + '"></div>' +
      '<div id="sfDowWrap"><label>星期</label><select id="sfDow">' +
      ['一','二','三','四','五','六','日'].map(d => '<option' + (d === p.dow ? ' selected' : '') + '>' + d + '</option>').join('') +
      '</select></div></div>' +
      '<div id="sfMinWrap"><label>每隔幾分鐘</label><input id="sfMinutes" type="number" min="1" max="10080" value="' + p.minutes + '"></div>' +
      '<div id="sfOnceWrap"><label>日期時間</label><input id="sfOnce" type="datetime-local" value="' + p.once + '"></div>' +
      '<label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#4a3f35">' +
      '<input id="sfEnabled" type="checkbox" style="width:auto" ' + (!item || item.enabled !== false ? 'checked' : '') + '> 啟用這個排程</label>' +
      (isNew ? '<label>要做什麼（說明）</label><textarea id="sfDesc" rows="3" placeholder="例如：提醒我檢查明天預約，整理成清單給我看"></textarea>' : '') +
      '<div class="row"><button type="button" class="schedBtn" id="sfCancel">取消</button>' +
      '<button type="button" class="schedBtn primary" id="sfSave">儲存</button></div>' +
      '</div></div>';
    const typeSel = $('sfType');
    typeSel.value = p.type;
    const paint = () => {
      const t = typeSel.value;
      $('sfTimeRow').style.display = (t === 'daily' || t === 'weekly') ? 'flex' : 'none';
      $('sfDowWrap').style.display = t === 'weekly' ? 'block' : 'none';
      $('sfMinWrap').style.display = t === 'interval' ? 'block' : 'none';
      $('sfOnceWrap').style.display = t === 'once' ? 'block' : 'none';
    };
    typeSel.addEventListener('change', paint);
    paint();
    $('sfCancel').addEventListener('click', renderSchedules);
    $('sfSave').addEventListener('click', () => {
      const title = $('sfTitle').value.trim();
      if (!title) { showToast('請先填排程名稱 🤍'); return; }
      const cadence = buildCadence(typeSel.value, $('sfTime').value || '09:00', $('sfDow').value, $('sfMinutes').value, $('sfOnce').value);
      if (!cadence) { showToast('請選好日期時間 🤍'); return; }
      const enabled = $('sfEnabled').checked;
      const desc = isNew ? $('sfDesc').value.trim() : '';
      if (isNew && !desc) { showToast('請寫一下這個排程要做什麼 🤍'); return; }
      confirmScheduleEdit(item, { title, cadence, enabled, desc });
    });
  }

  function confirmScheduleEdit(item, next) {
    const isNew = !item;
    const before = isNew ? '（新增）' :
      item.title + '／' + item.cadence + '／' + (item.enabled === false ? '停用' : '啟用');
    const after = next.title + '／' + next.cadence + '／' + (next.enabled ? '啟用' : '停用') +
      (next.desc ? '／說明：' + next.desc : '');
    const card = $('modalCard'), modal = $('modal');
    if (!card || !modal) return;
    card.innerHTML = '<h3>確認排程修改</h3><div class="sub">確認後送給毛毛，約每 5 分鐘檢查並同步到真排程，完成會在聊天窗回覆。</div>' +
      '<div class="kpiList"><div class="kpiItem"><b>原設定</b><small>' + escHtml(before) + '</small></div>' +
      '<div class="kpiItem"><b>新設定</b><small>' + escHtml(after) + '</small></div></div>' +
      '<div class="modalBtns"><button class="mBtn ghost" id="schedConfirmCancel">取消</button>' +
      '<button class="mBtn primary" id="schedConfirmOk">確認送出</button></div>';
    modal.classList.add('open');
    $('schedConfirmCancel').onclick = () => modal.classList.remove('open');
    $('schedConfirmOk').onclick = async () => {
      modal.classList.remove('open');
      await sendScheduleRequest(item, next);
    };
  }

  async function sendScheduleRequest(item, next) {
    if (!session) { openLogin(); hint('請先登入，登入後即可編輯排程並同步給毛毛。'); return; }
    const isNew = !item;
    const message = '【辦公室排程修改】\n' +
      '動作：' + (isNew ? '新增' : '修改') + '\n' +
      '排程ID：' + (isNew ? 'new' : (item.id || '')) + '\n' +
      (isNew ? '' : '原名稱：' + item.title + '\n原頻率：' + item.cadence + '\n原狀態：' + (item.enabled === false ? '停用' : '啟用') + '\n') +
      '新名稱：' + next.title + '\n' +
      '新頻率：' + next.cadence + '\n' +
      '新狀態：' + (next.enabled ? '啟用' : '停用') +
      (next.desc ? '\n說明：' + next.desc : '') +
      '\n請毛毛套用到真排程，驗證後更新辦公室排程顯示並回覆同步結果。';
    try {
      status('排程修改：送出中…');
      const task = await api({ action: 'muse_task', message, history: [] });
      if (task && task.task && task.task.id) addPending(task.task.id);
      if (!isNew && item.id) {
        const pending = loadSchedPending().filter(p => p.id !== item.id);
        pending.push({ id: item.id, title: next.title, cadence: next.cadence, enabled: next.enabled, at: Date.now() });
        saveSchedPending(pending);
      }
      pushMessage('maomao', '收到闆娘 🤍 排程修改已送出，等待毛毛同步到真排程，完成會在這裡回覆。');
      showToast('已送出，等待毛毛同步 🤍');
      renderSchedules();
      saveNow(true);
      await syncIfChanged();
      status('排程修改：已送出，等待毛毛同步');
    } catch (e) {
      status('排程修改：送出失敗');
      showToast('排程修改送出失敗：' + e.message, 6000);
    }
  }
  function addScheduleTab() {
    const nav = $('navTabs'), body = $('sideBody'), addBtn = $('addEmpBtn');
    if (!nav || !body || $('sec-schedule')) return;
    const btn = document.createElement('button');
    btn.className = 'navTab';
    btn.dataset.tab = 'schedule';
    btn.title = '排程';
    btn.innerHTML = '<span class="tabIcon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M7.5 14h3M7.5 17h6"/></svg></span><span class="tabLabel">排程</span>';
    if (addBtn) nav.insertBefore(btn, addBtn); else nav.appendChild(btn);
    const sec = document.createElement('div');
    sec.className = 'sideSec';
    sec.id = 'sec-schedule';
    body.appendChild(sec);
    btn.addEventListener('click', () => {
      document.body.classList.remove('collapsed');
      document.querySelectorAll('.navTab[data-tab]').forEach(x => x.classList.toggle('active', x === btn));
      const ab = $('addEmpBtn'); if (ab) ab.classList.remove('active');
      document.querySelectorAll('.sideSec').forEach(s => s.classList.toggle('active', s.id === 'sec-schedule'));
      renderSchedules();
    });
    renderSchedules();
  }
  async function renderMemory() {
    const sec = $('sec-memory');
    if (!sec) return;
    if (!session) {
      sec.innerHTML = '<div class="orgBox"><div class="orgTitle">共同記憶</div><div style="padding:10px 4px;font-size:13px;color:#8c7c6c">登入雲端辦公室後，可管理 GPT 與 Muse 共用的已核准記憶。</div></div>';
      return;
    }
    sec.innerHTML = '<div class="orgBox"><div class="orgTitle">共同記憶</div><div style="padding:10px 4px;font-size:13px;color:#8c7c6c">讀取中…</div></div>';
    try {
      const data = await api({ action: 'memory_list' });
      const memories = (data.knowledge || []).map(m =>
        '<div style="padding:10px 4px;border-bottom:1px solid #eee3d3">' +
          '<div style="font-size:12px;color:#66866c;font-weight:700">' + escHtml(m.category) + ' · v' + escHtml(m.version) + '</div>' +
          '<div style="font-size:14px;font-weight:700;color:#4a3f35;margin:3px 0">' + escHtml(m.title) + '</div>' +
          '<div style="font-size:12px;line-height:1.6;color:#76685b;white-space:pre-wrap">' + escHtml(m.content) + '</div>' +
          '<div style="font-size:10px;color:#a08b74;margin-top:4px">' + escHtml(m.memory_key) + '</div>' +
        '</div>'
      ).join('') || '<div style="padding:10px 4px;font-size:12px;color:#8c7c6c">目前尚無已核准的共同記憶。</div>';
      const proposals = (data.pending_proposals || []).map(p =>
        '<div style="padding:10px 4px;border-bottom:1px solid #eee3d3">' +
          '<div style="font-size:11px;color:#b07842;font-weight:700">待審核 · ' + escHtml(p.submitted_by) + ' · ' + escHtml(p.action) + '</div>' +
          '<div style="font-size:13px;font-weight:700;color:#4a3f35;margin:3px 0">' + escHtml(p.title) + '</div>' +
          '<div style="font-size:12px;line-height:1.55;color:#76685b;white-space:pre-wrap">' + escHtml(p.content) + '</div>' +
          '<div style="display:flex;gap:7px;margin-top:8px">' +
            '<button type="button" data-memory-review="approve" data-proposal-id="' + escHtml(p.id) + '" style="border:0;border-radius:9px;padding:7px 11px;background:#66866c;color:white;font-weight:700">核准</button>' +
            '<button type="button" data-memory-review="reject" data-proposal-id="' + escHtml(p.id) + '" style="border:0;border-radius:9px;padding:7px 11px;background:#f0e7da;color:#5b4d40;font-weight:700">拒絕</button>' +
          '</div></div>'
      ).join('') || '<div style="padding:8px 4px;font-size:12px;color:#8c7c6c">目前沒有待審核提案。</div>';
      sec.innerHTML =
        '<div class="orgBox"><div class="orgTitle">AI 員工待審核提案</div>' + proposals + '</div>' +
        '<div class="orgBox"><div class="orgTitle">已核准共同記憶</div>' + memories + '</div>';
      sec.querySelectorAll('[data-memory-review]').forEach(button => {
        button.addEventListener('click', async () => {
          const decision = button.dataset.memoryReview;
          const proposalId = button.dataset.proposalId;
          if (decision === 'reject' && !window.confirm('確定拒絕這筆共同記憶提案？')) return;
          try {
            await api({ action: 'memory_review_proposal', proposal_id: proposalId, decision });
            showToast(decision === 'approve' ? '共同記憶已核准 ✓' : '已拒絕記憶提案');
            renderMemory();
          } catch (e) { showToast('審核失敗：' + e.message); }
        });
      });
    } catch (e) {
      sec.innerHTML = '<div class="orgBox"><div class="orgTitle">共同記憶</div><div style="padding:10px 4px;font-size:13px;color:#b0552f">載入失敗：' + escHtml(e.message) + '</div></div>';
    }
  }

  function addMemoryTab() {
    const nav = $('navTabs'), body = $('sideBody'), addBtn = $('addEmpBtn');
    if (!nav || !body || $('sec-memory')) return;
    const btn = document.createElement('button');
    btn.className = 'navTab';
    btn.dataset.tab = 'memory';
    btn.title = '共同記憶';
    btn.innerHTML = '<span class="tabIcon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="4.5" r="1.6"/><circle cx="19" cy="16.5" r="1.6"/><circle cx="5" cy="16.5" r="1.6"/><path d="M12 6.1v2.9M14.6 13.8l2.8 1.6M9.4 13.8l-2.8 1.6"/></svg></span><span class="tabLabel">共同記憶</span>';
    const scheduleBtn = nav.querySelector('.navTab[data-tab="schedule"]');
    if (scheduleBtn && scheduleBtn.nextSibling) nav.insertBefore(btn, scheduleBtn.nextSibling);
    else if (addBtn) nav.insertBefore(btn, addBtn);
    else nav.appendChild(btn);
    const sec = document.createElement('div');
    sec.className = 'sideSec';
    sec.id = 'sec-memory';
    body.appendChild(sec);
    btn.addEventListener('click', () => {
      document.body.classList.remove('collapsed');
      document.querySelectorAll('.navTab[data-tab]').forEach(x => x.classList.toggle('active', x === btn));
      const ab = $('addEmpBtn'); if (ab) ab.classList.remove('active');
      document.querySelectorAll('.sideSec').forEach(s => s.classList.toggle('active', s.id === 'sec-memory'));
      renderMemory();
    });
    renderMemory();
  }

  addMemoryTab();
  addScheduleTab();
  addMemoryTab();
  $('aiCloudClose').addEventListener('click', closeLogin);
  overlay.addEventListener('click', e => { if (e.target === overlay) closeLogin(); });

  function waitForSdk() {
    return new Promise((resolve, reject) => {
      let tries = 0, fallbackTried = false, fallbackFailed = false;
      const timer = setInterval(() => {
        if (window.supabase && window.supabase.createClient) {
          clearInterval(timer); resolve();
        } else if (++tries === 30 && !fallbackTried) {
          // 主 CDN 載不到（手機網路/信箱內建瀏覽器常見）時，換備援 CDN 再試。
          fallbackTried = true;
          const sc = document.createElement('script');
          sc.onerror = () => { fallbackFailed = true; };
          sc.src = 'https://unpkg.com/@supabase/supabase-js@2.121.0/dist/umd/supabase.min.js';
          document.head.appendChild(sc);
        } else if (tries > 150 || (fallbackFailed && tries > 80)) {
          clearInterval(timer); reject(new Error('Supabase SDK 載入失敗，請檢查網路連線。'));
        }
      }, 100);
    });
  }

  function authCallbackParams() {
    const params = new URLSearchParams(location.search);
    const hash = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    return {
      code: params.get('code') || '',
      hasToken: !!(hash.get('access_token') || params.get('access_token')),
      error: params.get('error_description') || params.get('error') ||
        hash.get('error_description') || hash.get('error') || ''
    };
  }
  function cleanAuthUrl() {
    try { history.replaceState(null, '', location.pathname); } catch (_) {}
  }

  async function init() {
    // 手機信箱點登入連結時，常在信箱 App 的內建瀏覽器開啟，跟寄信的瀏覽器不同。
    // PKCE 需要寄信瀏覽器裡的 code verifier，跨瀏覽器會驗證失敗；
    // 改用 implicit flow，連結本身帶回登入憑證，手機信箱直接點開就能登入。
    const callback = authCallbackParams();
    const isCallback = !!(callback.code || callback.hasToken || callback.error);
    if (isCallback && !callback.error) status('雲端：驗證登入中…');
    await waitForSdk();
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
    });

    let resolveSignedIn;
    const signedIn = new Promise(resolve => { resolveSignedIn = resolve; });
    // Register early so the callback/session initialization cannot be missed.
    sb.auth.onAuthStateChange((event, nextSession) => {
      session = nextSession;
      if (session) {
        closeLogin();
        $('aiCloudLogin').textContent = '登出';
        renderSchedules();
        if (event === 'SIGNED_IN') resolveSignedIn(session);
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
          status('雲端：登入成功，準備同步…');
          // Defer Supabase calls outside the auth callback to avoid auth-lock deadlocks.
          setTimeout(async () => { await syncFromCloud(); startOfficeMessagePolling(); }, 0);
        }
      } else if (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
        revision = 0;
        lastSynced = '';
        if (!isCallback) status('雲端：未登入');
        $('aiCloudLogin').textContent = '登入同步';
        if (officeMessagePoll) { clearInterval(officeMessagePoll); officeMessagePoll = null; }
      }
    });

    let callbackError = callback.error;
    const got = await sb.auth.getSession();
    if (got.error) throw got.error;
    session = got.data && got.data.session;

    // 舊版 PKCE 連結（?code=）：同一個瀏覽器還能換到 session；
    // 若在信箱內建瀏覽器開啟會失敗，提示重新寄送新版連結。
    if (!session && callback.code) {
      try {
        const exchanged = await sb.auth.exchangeCodeForSession(callback.code);
        if (exchanged.error) throw exchanged.error;
        session = exchanged.data && exchanged.data.session;
      } catch (e) {
        callbackError = callbackError || (e && e.message) || '驗證碼交換失敗';
      }
    }
    // implicit 連結：先手動用 hash 憑證建立 session（信箱內建瀏覽器常讓自動偵測失效）。
    if (!session && callback.hasToken && !callbackError) {
      try {
        const hash = new URLSearchParams((location.hash || '').replace(/^#/, ''));
        const at = hash.get('access_token'), rt = hash.get('refresh_token');
        if (at && rt) {
          const set = await sb.auth.setSession({ access_token: at, refresh_token: rt });
          if (set.error) throw set.error;
          session = set.data && set.data.session;
        }
      } catch (e) {
        callbackError = callbackError || (e && e.message) || '登入憑證驗證失敗';
      }
    }
    if (!session && callback.hasToken && !callbackError) {
      session = await Promise.race([
        signedIn,
        new Promise(resolve => setTimeout(() => resolve(null), 8000))
      ]);
      if (!session) {
        const retry = await sb.auth.getSession();
        session = retry.data && retry.data.session;
      }
    }

    if (session) {
      $('aiCloudLogin').textContent = '登出';
      if (isCallback) {
        cleanAuthUrl();
        status('雲端：登入成功 ✓');
        showToast('登入成功 ✓ 正在同步雲端辦公室…');
      }
      await syncFromCloud();
      resumePendingMuseTasks();
    } else {
      status('雲端：未登入');
      if (isCallback) {
        cleanAuthUrl();
        showToast('登入未完成，請重新寄送登入連結', 6000);
        hint('登入驗證未完成' + (callbackError ? '：' + callbackError : '') +
          '。連結可能已使用過、已過期，或是舊版連結在信箱瀏覽器開啟。請按「寄送安全登入連結」重新寄一封，新版連結可直接在手機信箱點開登入。');
      }
      openLogin();
    }
    addAgentSelector();
    interceptChat();
    syncTimer = setInterval(() => { if (!document.hidden) syncIfChanged(); }, 10000);
    setInterval(() => { if (!document.hidden && session) syncFromCloud(); }, 20000);
    let lastResumeSync = 0;
    const resumeSync = () => {
      if (!session || document.hidden) return;
      const now = Date.now();
      if (now - lastResumeSync < 3000) return;
      lastResumeSync = now;
      syncFromCloud().then(() => refreshOfficeMessages());
    };
    document.addEventListener('visibilitychange', resumeSync);
    window.addEventListener('pageshow', resumeSync);
    window.addEventListener('focus', resumeSync);
    window.addEventListener('online', resumeSync);
    // Consume queued GPT work and persist formal reviews after login, then poll at a restrained cadence.
    setTimeout(() => { if (session) runGptWorkerTick(); }, 1800);
    setInterval(() => { if (!document.hidden && session) runGptWorkerTick(); }, 60000);
  }

  let loginRequestBusy = false;
  let loginCooldownUntil = 0;
  let loginCooldownTimer = null;

  function startLoginCooldown(seconds, message) {
    loginCooldownUntil = Date.now() + seconds * 1000;
    const button = $('aiCloudSendLink');
    button.disabled = true;
    button.style.opacity = '0.6';
    clearInterval(loginCooldownTimer);
    const tick = () => {
      const left = Math.max(0, Math.ceil((loginCooldownUntil - Date.now()) / 1000));
      if (left <= 0) {
        clearInterval(loginCooldownTimer);
        button.disabled = false;
        button.style.opacity = '';
        button.textContent = '寄送登入信';
      } else {
        button.textContent = '請稍候 ' + left + ' 秒';
      }
    };
    hint(message);
    tick();
    loginCooldownTimer = setInterval(tick, 1000);
  }

  $('aiCloudEmail').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('aiCloudSendLink').click(); }
  });
  $('aiCloudSendLink').addEventListener('click', async () => {
    if (loginRequestBusy || Date.now() < loginCooldownUntil) return;
    const email = $('aiCloudEmail').value.trim();
    if (!email) return hint('請輸入管理帳號 Email。');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return hint('Email 格式不正確，請檢查後再寄送。');
    if (!sb) return hint('登入服務仍在初始化，請稍後再試。');

    loginRequestBusy = true;
    const button = $('aiCloudSendLink');
    button.disabled = true;
    button.textContent = '正在寄送…';
    hint('正在寄送登入連結，請勿重複點擊…');
    try {
      const { error } = await sb.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          emailRedirectTo: new URL(location.pathname, location.origin).href
        }
      });
      if (error) {
        const message = String(error.message || '未知錯誤');
        if (/rate.?limit|too many|429/i.test(message)) {
          startLoginCooldown(300, '登入信寄送已達頻率限制。請停止重寄，至少等候 5 分鐘後再試；若仍受限，請再延後。');
        } else {
          button.disabled = false;
          button.textContent = '寄送登入信';
          hint('寄送失敗：' + message);
        }
      } else {
        startLoginCooldown(60, '已寄出登入信。桌面圖示版請長按複製信裡的登入連結，回到這裡貼上下方欄位按「在這裡完成驗證」，不要直接點連結；暫時不要再次寄送。'); setTimeout(()=>{const c=$('aiCloudCode'); if(c) c.focus();},300);
      }
    } catch (error) {
      button.disabled = false;
      button.textContent = '寄送登入信';
      hint('寄送時發生問題：' + (error && error.message ? error.message : '請稍後再試。'));
    } finally {
      loginRequestBusy = false;
    }
  });

  $('aiCloudCode').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); $('aiCloudVerify').click(); }
  });
  $('aiCloudVerify').addEventListener('click', async () => {
    const raw = $('aiCloudCode').value.trim();
    const email = $('aiCloudEmail').value.trim();
    if (!raw) return hint('請貼上登入信裡的連結，或輸入信裡的驗證碼。');
    if (!sb) return hint('登入服務仍在初始化，請稍後再試。');
    const btn = $('aiCloudVerify');
    btn.disabled = true; btn.textContent = '驗證中…';
    try {
      let result;
      const hashMatch = raw.match(/[?&#]token_hash=([^&\s]+)/);
      if (hashMatch) {
        const typeMatch = raw.match(/[?&#]type=([^&\s]+)/);
        result = await sb.auth.verifyOtp({ token_hash: decodeURIComponent(hashMatch[1]), type: typeMatch ? decodeURIComponent(typeMatch[1]) : 'email' });
      } else if (/^\d{6,8}$/.test(raw.replace(/\s/g, ''))) {
        if (!email) { btn.disabled=false; btn.textContent='在這裡完成驗證'; return hint('輸入驗證碼時，請先在上方填管理帳號 Email。'); }
        result = await sb.auth.verifyOtp({ email, token: raw.replace(/\s/g, ''), type: 'email' });
      } else {
        btn.disabled=false; btn.textContent='在這裡完成驗證';
        return hint('看不懂這個內容。請完整複製登入信裡的連結貼上，或輸入信裡的數字驗證碼。');
      }
      if (result.error) throw result.error;
      session = result.data && result.data.session;
      if (!session) throw new Error('驗證未建立登入狀態，請重新寄送登入信再試。');
      $('aiCloudCode').value = '';
      closeLogin();
      $('aiCloudLogin').textContent = '登出';
      status('雲端：登入成功 ✓');
      showToast('登入成功 ✓ 正在同步雲端辦公室…');
      await syncFromCloud();
      resumePendingMuseTasks();
      runGptWorkerTick();
    } catch (e) {
      hint('驗證失敗：' + (e && e.message ? e.message : '連結或驗證碼可能已使用過或過期，請重新寄送登入信。'));
    } finally {
      btn.disabled = false; btn.textContent = '在這裡完成驗證';
    }
  });

  async function signOut() {
    if (!sb) return;
    if (!confirm('要登出美瑀SPA雲端辦公室嗎？本機資料仍會保留。')) return;
    await sb.auth.signOut();
  }

  function safeSnapshot() {
    const copy = JSON.parse(JSON.stringify(state));
    if (window.__isOldInterChatLine) copy.chat = (copy.chat || []).filter(m => !window.__isOldInterChatLine(m));
    (copy.chat || []).forEach(m => { if (m && m.audio) delete m.audio; });
    return copy;
  }
  function mergeArrayById(remote, local) {
    const map = new Map();
    (local || []).forEach(x => { if (x && x.id != null) map.set(String(x.id), x); });
    (remote || []).forEach(x => { if (x && x.id != null) map.set(String(x.id), x); });
    return [...map.values()];
  }
  function normalizeSnapshotPayload(payload) {
    let value = payload;
    if (typeof value === 'string') {
      try { value = JSON.parse(value); }
      catch (_) { throw new Error('雲端舊版資料格式無法解析，已停止合併以保護資料。'); }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('雲端同步資料格式不正確，已停止合併以保護資料。');
    }
    const clean = {};
    Object.keys(value).forEach(key => {
      // Older sync versions accidentally expanded a JSON string into character-index keys.
      if (!/^(0|[1-9]\d*)$/.test(key)) clean[key] = value[key];
    });
    return clean;
  }
  function mergeState(remote, local) {
    const out = Object.assign({}, remote || {}, local || {});
    out.agents = mergeArrayById(remote && remote.agents, local && local.agents);
    out.tasks = mergeArrayById(remote && remote.tasks, local && local.tasks).filter(t => t && !['t0','t1','t2','t3'].includes(t.id));
    out.notifications = mergeArrayById(remote && remote.notifications, local && local.notifications).filter(n => n && n.id !== 'n1');
    const logs = [...(remote && remote.logs || []), ...(local && local.logs || [])];
    const logMap = new Map();
    logs.forEach(x => { const k=[x.actor,x.detail].join('|'); if(!logMap.has(k)) logMap.set(k, x); });
    out.logs = [...logMap.values()]
      .filter(x => !(window.__logKeep) || window.__logKeep(x))
      .slice(0, 30);
    const chats = [...(remote && remote.chat || []), ...(local && local.chat || [])];
    const chatMap = new Map();
    chats.forEach(x => chatMap.set(x.id ? 'id:'+x.id : [x.from,x.text].join('|'), x));
    const stripDone = t => String(t || '').trim().replace(/^做好了\s*🤍?\s*/, '').trim();
    const deduped = [];
    [...chatMap.values()]
      .filter(m => m && !(window.__isOldInterChatLine && window.__isOldInterChatLine(m)))
      .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
      .forEach(m => {
        const body = stripDone(m.text);
        const dup = deduped.some(x => x.from === m.from && stripDone(x.text) === body &&
          (body.length > 40 || !x.created_at || !m.created_at ||
           Math.abs(new Date(x.created_at) - new Date(m.created_at)) < 600000));
        if (!dup) deduped.push(m);
      });
    out.chat = deduped.slice(-1000);
    const rPref = remote && remote.chatTargetPref, lPref = local && local.chatTargetPref;
    out.chatTargetPref = (rPref && lPref)
      ? (String(rPref.at || '') >= String(lPref.at || '') ? rPref : lPref)
      : (rPref || lPref || undefined);
    out.deletedIds = [...new Set([...(remote && remote.deletedIds || []), ...(local && local.deletedIds || [])])];
    out.ownerReviewedTasks = [...new Set([...(remote && remote.ownerReviewedTasks || []), ...(local && local.ownerReviewedTasks || [])])];
    out.ownerCancelledTasks = [...new Set([...(remote && remote.ownerCancelledTasks || []), ...(local && local.ownerCancelledTasks || [])])];
    out.ownerReopenTasks = [...new Set([...(remote && remote.ownerReopenTasks || []), ...(local && local.ownerReopenTasks || [])])];
    out.agents = out.agents.filter(a => a.id === 'boss' || !out.deletedIds.includes(a.id));
    return out;
  }
  function snapshotText() { return JSON.stringify(safeSnapshot()); }

  async function api(body) {
    if (!session) throw new Error('請先登入雲端辦公室。');
    const { data, error } = await sb.functions.invoke(API_FUNCTION, { body });
    if (error) {
      let message = error.message || '雲端服務呼叫失敗';
      try { const c = error.context && await error.context.json(); if (c && c.error) message = c.error; } catch (_) {}
      throw new Error(message);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }


  async function syncFromCloud() {
    if (!session || syncBusy) return;
    syncBusy = true;
    status('雲端：讀取中…');
    try {
      const remote = await api({ action: 'sync_load' });
      // Clean local state too: a prior failed merge may have left character-index keys in memory.
      state = normalizeSnapshotPayload(state);
      if (remote.snapshot) {
        revision = Number(remote.snapshot.revision || 0);
        const remotePayload = normalizeSnapshotPayload(remote.snapshot.payload);
        const merged = mergeState(remotePayload, state);
        state = merged;
        if (state.chatTargetPref && ['maomao','gpt','gemini','all'].includes(state.chatTargetPref.target)) {
          selectedAgent = state.chatTargetPref.target;
          const sel = $('aiOfficeTarget'); if (sel) sel.value = selectedAgent;
          try { localStorage.setItem('aiOfficeChatTarget', selectedAgent); } catch (_) {}
        }
        normalizeOfficeChat();
        renderStage(); renderSide(); renderChat(); saveNow(true);
        const mergedText = snapshotText();
        const remoteText = JSON.stringify(remotePayload);
        lastSynced = remoteText;
        if (mergedText !== remoteText) await saveCloud(mergedText);
      } else {
        revision = 0;
        normalizeOfficeChat();
        await saveCloud(snapshotText());
      }
      await refreshHealth();
    } catch (e) {
      status('雲端：同步失敗');
      console.error('[美瑀SPA cloud sync]', e);
    } finally {
      syncBusy = false;
    }
  }

  async function saveCloud(textValue) {
    const payload = JSON.parse(textValue);
    const saved = await api({ action: 'sync_save', payload, base_revision: revision });
    if (saved.conflict && saved.snapshot) {
      revision = Number(saved.snapshot.revision || 0);
      state = mergeState(saved.snapshot.payload, state);
      normalizeOfficeChat();
      renderStage(); renderSide(); renderChat(); saveNow(true);
      const retry = await api({ action: 'sync_save', payload: safeSnapshot(), base_revision: revision });
      if (retry.conflict) throw new Error('其他裝置正在更新資料，請稍後再同步。');
      revision = Number(retry.snapshot.revision || 0);
      lastSynced = snapshotText();
      return;
    }
    revision = Number(saved.snapshot.revision || 0);
    lastSynced = snapshotText();
  }


  async function refreshCloudTasks() {
    if (!session) return;
    try {
      const data = await api({ action: 'task_list' });
      const list = Array.isArray(data) ? data : (data.tasks || data.items || []);
      if (window.__setCloudTasks) window.__setCloudTasks(list);
    } catch (e) { console.warn('[美瑀SPA task_list]', e); }
  }
  window.__fetchTaskDetail = async function (taskId) { return api({ action: 'muse_task_status', task_id: taskId }); };
  window.__reviewCloudTask = async function (taskId, decision, note) { const result = await api({ action: 'task_review', task_id: taskId, decision, note: note || '闆娘於組織頁完成審核' }); await refreshCloudTasks(); return result; };
  async function refreshWorkLogs() {
    if (!session) return;
    try {
      const data = await api({ action: 'work_logs' });
      if (!data || data.ok !== true || !Array.isArray(data.logs) || !Array.isArray(data.results)) {
        throw new Error('工作紀錄 API 回傳格式不完整，未能確認雲端紀錄已載入。');
      }
      workLogsErrorShown = '';
      const rows = data.logs;
      const results = data.results;
      window.__workLogsDiagnostics = { ok: true, logs: rows.length, results: results.length, fetched_at: new Date().toISOString() };
      if (!window.__workLogsFirstSuccessNotified) {
        window.__workLogsFirstSuccessNotified = true;
        showToast('工作紀錄已從雲端載入：' + rows.length + ' 筆事件、' + results.length + ' 筆成果', 5000);
      }
      const actorName = value => ({muse:'毛毛（Muse）',chatgpt:'GPT',human:'闆娘',system:'系統'}[String(value||'').toLowerCase()] || String(value||'工作系統'));
      const logItems = rows.map(x => ({
        id: 'db-log-' + x.id,
        time: new Date(x.created_at).toLocaleString('zh-TW', { hour12:false }),
        actor: actorName(x.actor),
        detail: '[' + String(x.event_type || '工作事件') + '] ' + (x.task_title ? '【' + x.task_title + '】' : '') + String(x.message || ''),
        created_at: x.created_at
      }));
      const resultItems = results.map(x => {
        let content = x.content;
        if (typeof content !== 'string') content = JSON.stringify(content);
        return {
          id: 'db-result-' + x.id,
          time: new Date(x.created_at).toLocaleString('zh-TW', { hour12:false }),
          actor: actorName(x.actor),
          detail: '[成果交付／' + String(x.event_type || 'result') + '] ' + (x.task_title ? '【' + x.task_title + '】' : '') + String(content || '').slice(0, 1200),
          created_at: x.created_at
        };
      });
      const merged = [...logItems, ...resultItems].sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
      const local = (state.logs || []).filter(x => !String(x.id || '').startsWith('db-log-') && !String(x.id || '').startsWith('db-result-'));
      state.logs = [...merged, ...local].slice(0, 200);
      if (typeof renderLog === 'function') renderLog();
    } catch (e) {
      const message = String(e && e.message || e || '未知錯誤');
      console.error('[美瑀SPA work_logs]', message);
      window.__workLogsDiagnostics = { ok: false, error: message, fetched_at: new Date().toISOString() };
      status('工作紀錄載入失敗');
      if (workLogsErrorShown !== message) {
        workLogsErrorShown = message;
        showToast('工作紀錄載入失敗：' + message, 7000);
      }
    }
  }

  async function runGptWorkerTick() {
    if (!session || gptTickBusy || document.hidden) return;
    gptTickBusy = true;
    try {
      const response = await api({ action: 'gpt_bridge', bridge_action: 'gpt_worker_tick' });
      const outcome = response && response.result ? response.result : {};
      if (response.ok !== true || outcome.ok !== true) {
        throw new Error(outcome.error || response.error || 'GPT worker tick 未成功。');
      }
      if (outcome.action_taken && outcome.action_taken !== 'no_work' && outcome.action_taken !== 'review_conflict') {
        await Promise.all([refreshCloudTasks(), refreshWorkLogs()]);
      }
    } catch (e) {
      console.warn('[美瑀SPA gpt_worker_tick]', e);
    } finally {
      gptTickBusy = false;
    }
  }

  async function refreshHealth() {
    await Promise.all([refreshCloudTasks(), refreshWorkLogs()]);
    try {
      const h = await api({ action: 'health' });
      if (!h.gptConfigured) status('雲端✓ GPT待設定');
      else if (h.museAgentActive) status('GPT／Muse：已就緒 ✓');
      else status('GPT已就緒・Muse待連線');
    } catch (_) { status('雲端：已同步 ✓'); }
  }

  async function syncIfChanged() {
    if (!session || syncBusy) return;
    const now = snapshotText();
    if (now === lastSynced) return;
    syncBusy = true;
    try {
      await saveCloud(now);
      if (!sendBusy) status('雲端：已同步 ✓');
    } catch (e) {
      const errorMessage = String(e && e.message || e || '未知錯誤').slice(0, 180);
      if (!sendBusy) status('雲端：待重試');
      showToast('雲端同步失敗：' + errorMessage, 7000);
      console.warn('[美瑀SPA cloud sync]', e);
    } finally {
      syncBusy = false;
    }
  }

  function addAgentSelector() {
    const bar = $('chatBar');
    const input = $('chatInput');
    if (!bar || !input || $('aiOfficeTarget')) return;
    const select = document.createElement('select');
    select.id = 'aiOfficeTarget';
    select.setAttribute('aria-label', '選擇聊天 AI 員工');
    select.innerHTML = '<option value="maomao">毛毛</option><option value="gpt">GPT</option><option value="gemini">酷企鵝專家</option><option value="all">全AI</option>';
    select.value = selectedAgent;
    select.addEventListener('change', () => { selectedAgent = select.value; try { localStorage.setItem('aiOfficeChatTarget', selectedAgent); } catch (_) {}
      try { state.chatTargetPref = { target: selectedAgent, at: new Date().toISOString() }; saveNow(true); syncIfChanged(); } catch (_) {} });
    bar.insertBefore(select, input);
    addPhotoButton(bar, input, select);
  }

  // 傳照片給酷企鵝專家：選圖預覽，送出後由毛毛轉送 Gemini 分析（專家未直連後台，畫面講清流程）
  let pendingPhoto = null; // {dataUrl, thumb, name}
  function addPhotoButton(bar, input, select) {
    if ($('aiPhotoBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'aiPhotoBtn'; btn.title = '傳照片給酷企鵝專家分析';
    btn.setAttribute('aria-label', '傳照片給酷企鵝專家分析');
    btn.textContent = '📷';
    btn.style.cssText = 'flex:0 0 auto;width:38px;height:38px;border-radius:50%;border:1px solid #dfd2c2;background:#fffdf8;font-size:17px;cursor:pointer;align-self:center';
    const file = document.createElement('input');
    file.type = 'file'; file.accept = 'image/*'; file.id = 'aiPhotoInput'; file.style.display = 'none';
    const chip = document.createElement('div');
    chip.id = 'aiPhotoChip';
    chip.style.cssText = 'display:none;align-items:center;gap:9px;margin:0 4px 8px;padding:7px 10px;border:1px solid #dfd2c2;border-radius:14px;background:#fffdf8;font-size:12.5px;color:#5b4d40';
    bar.parentNode.insertBefore(chip, bar);
    btn.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0]; file.value = '';
      if (!f) return;
      try {
        pendingPhoto = await preparePhoto(f);
        select.value = 'gemini'; selectedAgent = 'gemini';
        chip.innerHTML = '';
        const img = document.createElement('img');
        img.src = pendingPhoto.thumb; img.alt = '待傳照片預覽';
        img.style.cssText = 'width:44px;height:44px;object-fit:cover;border-radius:10px';
        const note = document.createElement('span');
        note.textContent = '照片已選好，送出後由毛毛轉送酷企鵝專家分析，結果回覆在這裡。請不要傳顧客資料照片。';
        note.style.flex = '1';
        const rm = document.createElement('button');
        rm.type = 'button'; rm.textContent = '移除';
        rm.style.cssText = 'border:0;border-radius:9px;padding:6px 10px;background:#f0e7da;color:#5b4d40;font-weight:700;cursor:pointer';
        rm.addEventListener('click', clearPendingPhoto);
        chip.append(img, note, rm);
        chip.style.display = 'flex';
        input.focus();
      } catch (e) { showToast('照片讀取失敗：' + e.message, 5000); }
    });
    bar.insertBefore(btn, input);
    bar.appendChild(file);
  }
  function clearPendingPhoto() {
    pendingPhoto = null;
    const chip = $('aiPhotoChip'); if (chip) { chip.style.display = 'none'; chip.innerHTML = ''; }
  }
  function preparePhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const make = (maxSide, q) => {
            const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.naturalWidth * scale));
            c.height = Math.max(1, Math.round(img.naturalHeight * scale));
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            return c.toDataURL('image/jpeg', q);
          };
          let dataUrl = make(720, 0.68);
          if (dataUrl.length > 170000) dataUrl = make(560, 0.6);
          if (dataUrl.length > 170000) dataUrl = make(440, 0.55);
          resolve({ dataUrl, thumb: make(220, 0.62), name: file.name || '照片' });
        } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('不是可讀取的圖片')); };
      img.src = url;
    });
  }

  // 統一聊天訊息格式：修正模型常見的字面 \\n、JSON 物件與過長連續字串。
  function normalizeOfficeText(value) {
    let text = String(value == null ? '' : value);
    // Convert literal escaped line breaks from model output into real line breaks.
    text = text.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').replace(/\\r/g, '\n');
    text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') text = String(parsed.note || parsed.message || '');
      } catch (_) {}
    }
    // 闆娘規則 2026-12-28：聊天窗只留人看得懂的自然對話。
    text = text.replace(/^\[[a-z_]+\]\s*[^\n]*\n?/i, '');
    text = text.replace(/【GPT 正式審核｜APPROVE】/g, '我看過了，審核通過。');
    text = text.replace(/【GPT 正式審核｜REWORK】/g, '我看過了，有幾個地方需要補上。');
    text = text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '');
    text = text.replace(/HTTP\s*\d{3}/gi, '');
    text = text.replace(/\b(list_task_messages|send_message|task_event|needs_approval|internal_only|owner_approval_required|bridge_version|client_message_id)\b/g, '');
    text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return text;
  }
  function chatBodyKey(text) { return normalizeOfficeText(text).replace(/^做好了\s*🤍?\s*/, '').trim(); }
  function isDuplicateChat(from, text, atMs) {
    const body = chatBodyKey(text);
    return (state.chat || []).some(m => {
      if (!m || m.from !== from || chatBodyKey(m.text || '') !== body) return false;
      if (body.length > 40 || !m.created_at) return true;
      return Math.abs(new Date(m.created_at).getTime() - atMs) < 600000;
    });
  }
  function sortChat() {
    state.chat = (state.chat || []).slice().sort((a, b) =>
      String(a && a.created_at || '').localeCompare(String(b && b.created_at || ''))).slice(-1000);
  }
  function normalizeOfficeChat() {
    if (!Array.isArray(state.chat)) return false;
    let changed = false;
    const beforeCount = state.chat.length;
    state.chat = state.chat.filter(m => !m || (m.message_type !== 'task_event' && m.message_type !== 'review'));
    if (state.chat.length !== beforeCount) changed = true;
    state.chat.forEach(m => {
      if (!m || typeof m.text !== 'string') return;
      const formatted = normalizeOfficeText(m.text);
      if (formatted !== m.text) { m.text = formatted; changed = true; }
    });
    return changed;
  }

  let officeMessagePoll = null;
  let officeMessageBusy = false;
  async function refreshOfficeMessages() {
    if (!session || officeMessageBusy) return;
    officeMessageBusy = true;
    try {
      const data = await api({ action: "chat_messages" });
      if (!data || data.ok !== true || !Array.isArray(data.messages)) throw new Error("共同訊息中心回傳格式不正確");
      let changed = false;
      for (const row of data.messages) {
        if (row.message_type && row.message_type !== 'chat') continue;
        const id = "office_msg_" + row.id;
        if ((state.chat || []).some(m => m && m.id === id)) continue;
        const rawBody = String(row.body || "");
        const isKu = rawBody.trimStart().startsWith('【酷企鵝專家回覆】');
        const from = isKu ? "gemini" : row.sender === "owner" ? "me" : row.sender === "chatgpt" ? "gpt" : row.sender === "muse" ? "maomao" : "system";
        const body = normalizeOfficeText(rawBody.replace(/^【酷企鵝專家回覆】\s*/, ""));
        const duplicate = isDuplicateChat(from, body, new Date(row.created_at).getTime());
        if (duplicate) continue;
        state.chat.push({ id, from, text: body, created_at: row.created_at, thread_key: row.thread_key, task_id: row.task_id, message_type: row.message_type });
        changed = true;
      }
      if (normalizeOfficeChat()) changed = true;
      if (changed) { sortChat(); renderChat(); saveNow(true); }
      window.__officeMessageCenter = { ok: true, count: data.messages.length, checked_at: new Date().toISOString() };
    } catch (e) {
      window.__officeMessageCenter = { ok: false, error: String(e && e.message || e), checked_at: new Date().toISOString() };
      console.warn("[美瑀SPA shared chat]", e);
    } finally { officeMessageBusy = false; }
  }
  function startOfficeMessagePolling() {
    if (officeMessagePoll) clearInterval(officeMessagePoll);
    refreshOfficeMessages();
    officeMessagePoll = setInterval(() => { if (!document.hidden) refreshOfficeMessages(); }, 5000);
  }
  function pushMessage(from, text, fixedId, quote) {
    const id = fixedId || ('cloud_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,7));
    if ((state.chat || []).some(m => m && m.id === id) || isDuplicateChat(from, text, Date.now())) return;
    state.chat.push({ id, from, text: normalizeOfficeText(text), quote: quote || undefined, created_at: new Date().toISOString() });
    state.chat = state.chat.slice(-1000);
    renderChat(); saveNow(true);
  }

  // 毛毛任務可能要等幾分鐘才被領取完成；把待回覆任務記在本機，
  // 頁面開著時持續檢查，重新整理或重新登入後也會接著等，完成自動顯示。
  const PENDING_KEY = 'aiOfficePendingMuseTasks';
  let pendingPollTimer = null;
  function loadPending() {
    try {
      const list = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
      const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
      return Array.isArray(list) ? list.filter(x => x && x.id && x.at > cutoff).slice(-10) : [];
    } catch (_) { return []; }
  }
  function savePending(list) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-10))); } catch (_) {}
  }
  function addPending(id, kind) {
    const list = loadPending().filter(x => x.id !== id);
    list.push({ id, at: Date.now(), kind: kind || 'maomao' });
    savePending(list);
  }
  const KU_PREFIX = '【酷企鵝專家回覆】';
  function stripKuPrefix(text) { return String(text || '').replace(/^【酷企鵝專家回覆】\s*/, ''); }
  function removePending(id) { savePending(loadPending().filter(x => x.id !== id)); }

  function attachTaskReviewControls(taskId, canApprove) {
    const messageId = 'cloud_task_review_' + taskId;
    const messageNode = Array.from(document.querySelectorAll('[data-mid]')).find(node => node.getAttribute('data-mid') === messageId);
    const target = messageNode && messageNode.querySelector('.txt');
    if (!target || target.querySelector('.taskReviewActions')) return;
    const actions = document.createElement('div');
    actions.className = 'taskReviewActions';
    actions.style.cssText = 'display:flex;gap:7px;flex-wrap:wrap;margin-top:9px';
    if (canApprove) {
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.textContent = '核准完成';
      approve.style.cssText = 'border:0;border-radius:9px;padding:7px 11px;background:#66866c;color:white;font-weight:700';
      approve.addEventListener('click', async () => {
        approve.disabled = true;
        try {
          await api({ action: 'task_review', task_id: taskId, decision: 'approve' });
          removePending(taskId);
          const item = (state.chat || []).find(m => m.id === messageId);
          if (item) item.text = '闆娘已核准這份成果，任務正式完成。';
          renderChat(); saveNow(true); showToast('任務已核准完成 ✓');
        } catch (e) { approve.disabled = false; showToast('核准失敗：' + e.message); }
      });
      actions.appendChild(approve);
    }
    const rework = document.createElement('button');
    rework.type = 'button';
    rework.textContent = '要求補做';
    rework.style.cssText = 'border:0;border-radius:9px;padding:7px 11px;background:#f0e7da;color:#5b4d40;font-weight:700';
    rework.addEventListener('click', async () => {
      if (!window.confirm('要將這筆任務退回佇列，請 Muse 補做嗎？')) return;
      rework.disabled = true;
      try {
        await api({ action: 'task_review', task_id: taskId, decision: 'rework', note: '闆娘要求補做' });
        const item = (state.chat || []).find(m => m.id === messageId);
        if (item) item.text = '闆娘已要求補做，任務已重新排入雲端佇列。';
        actions.remove();
        renderChat(); saveNow(true); showToast('任務已退回補做');
        resumePendingMuseTasks();
      } catch (e) { rework.disabled = false; showToast('退回失敗：' + e.message); }
    });
    actions.appendChild(rework);
    target.appendChild(actions);
  }

  function showTaskReview(taskId, taskStatus, hasResult) {
    const messageId = 'cloud_task_review_' + taskId;
    const text = taskStatus === 'needs_approval'
      ? '毛毛已提交成果，這筆任務正在等待闆娘審核。'
      : '這筆任務已暫停，系統尚未收到近期心跳；請決定是否要求補做。';
    pushMessage('maomao', text, messageId);
    attachTaskReviewControls(taskId, !!hasResult);
  }


  async function checkPendingOnce() {
    if (!session) return;
    for (const item of loadPending()) {
      try {
        const result = await api({ action: 'muse_task_status', task_id: item.id });
        const st = result.task && result.task.status;
        if (st === 'completed') {
          const text = (result.results || []).map(x => {
            const c = x.content;
            return typeof c === 'string' ? c : JSON.stringify(c);
          }).join('\n');
          const output = result.task.output_payload || {};
          const isKu = item.kind === 'gemini' || String(text || '').startsWith(KU_PREFIX);
          pushMessage(isKu ? 'gemini' : 'maomao', stripKuPrefix(text || output.reply || output.text || '毛毛已完成任務，請查看工作紀錄。'), 'cloud_task_' + item.id);
          if (window.addLog) addLog(isKu ? '酷企鵝專家' : '毛毛', '完成任務：' + ((result.task && result.task.title) || '雲端任務'));
          poseDone(isKu ? 'gemini' : 'maomao');
          status(isKu ? '專家：已回覆 ✓' : '毛毛：已回報 ✓');
          showToast(isKu ? '酷企鵝專家已回覆 ✓' : '毛毛已回覆 ✓');
          removePending(item.id);
          syncIfChanged();
        } else if (st === 'needs_approval' || st === 'blocked') {
          const hasResult = (result.results || []).length > 0 || (result.task.output_payload && Object.keys(result.task.output_payload).length > 0);
          showTaskReview(item.id, st, hasResult);
          if (window.addLog && !(state.logs||[]).some(l=>String(l.detail||'').includes(item.id))) addLog('毛毛', '任務待確認：' + ((result.task && result.task.title) || item.id));
        } else if (st === 'failed' || st === 'cancelled') {
          pushMessage('maomao', '這筆任務沒有完成（' + st + '），請再交辦一次或在 Muse 聊天跟我說。', 'cloud_task_' + item.id);
          removePending(item.id);
          syncIfChanged();
        }
      } catch (e) { console.warn('[Muse pending poll]', e); }
    }
    if (!loadPending().length && pendingPollTimer) {
      clearInterval(pendingPollTimer);
      pendingPollTimer = null;
    }
  }
  function resumePendingMuseTasks() {
    if (!loadPending().length) return;
    checkPendingOnce();
    if (!pendingPollTimer) pendingPollTimer = setInterval(checkPendingOnce, 20000);
  }

  function historyForApi() {
    return (state.chat || []).slice(-13, -1)
      .filter(m => m && typeof m.text === 'string' && ['me','gpt','maomao','gemini'].includes(m.from))
      .map(m => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text.slice(0,4000) }));
  }

  function showTyping(id) { try { if (window.__showTyping) window.__showTyping(id, 0); } catch (_) {} }
  function hideTyping(id) { try { if (window.__hideTyping) window.__hideTyping(id); } catch (_) {} }
  function poseDone(id) { try { if (window.__poseDone) window.__poseDone(id); } catch (_) {} }

  // 單一 AI 送出（全AI 時兩邊並行呼叫，互不等待、互不擋住）
  async function sendToGpt(message, history, onStatus) {
    showTyping('gpt');
    try {
      if (onStatus) onStatus('working');
      const result = await api({ action: 'gpt_chat', message, history });
      if (!result.reply) { if (onStatus) onStatus('failed'); return false; }
      pushMessage('gpt', result.reply);
      poseDone('gpt');
      if (onStatus) onStatus('done');
      return true;
    } catch (e) {
      console.warn('[美瑀SPA GPT chat]', e);
      // GPT 不在時不回覆闆娘（2026-12-28 闆娘指定），只留狀態列。
      if (onStatus) onStatus('failed');
      return false;
    } finally {
      hideTyping('gpt');
    }
  }

  async function askGptForTeam(message, history) {
    const result = await api({ action: 'gpt_chat', message, history });
    const reply = String(result.reply || '').trim();
    if (!reply) throw new Error('GPT 沒有產生可用內容。');
    return reply;
  }

  // 全AI採協作交接：GPT先規劃、Muse執行、GPT依實際成果驗收。
  async function sendCollaborativeTeam(messageForAi, history, onStatus) {
    showTyping('gpt');
    let plan = '';
    try {
      if (onStatus) onStatus('planning');
      plan = await askGptForTeam(
        '請先判斷這項需求是否需要跨角色實際執行。若只是一般問答、解釋或簡單建議，第一行必須輸出 [NO_DISPATCH]，然後直接回答，不要派工。若需要實際執行或多步驟協作，請列出目標、工作步驟、負責角色、交付物、驗收標準、風險及需要闆娘核准的事項。這一階段只規劃，不要宣稱已執行，也不要自行建立任務。\n\n闆娘需求：' + messageForAi,
        history
      );
      if (plan.trimStart().startsWith('[NO_DISPATCH]')) {
        pushMessage('gpt', plan.replace(/^\[NO_DISPATCH\]\s*/, ''));
        poseDone('gpt');
        if (onStatus) onStatus('done');
        return true;
      }
      pushMessage('gpt', '【GPT 工作規劃】\n' + plan);
      poseDone('gpt');
    } catch (e) {
      console.warn('[美瑀SPA GPT planning]', e);
      // GPT 不在時不回覆闆娘，也不盲目派工。
      if (onStatus) onStatus('failed');
      return false;
    } finally { hideTyping('gpt'); }

    showTyping('maomao');
    let taskId = '';
    try {
      if (onStatus) onStatus('dispatching');
      const boundedMessage = messageForAi.slice(0, 6500);
      const boundedPlan = plan.slice(0, 3500);
      const handoff = '【闆娘原始需求】\n' + boundedMessage + '\n\n【GPT 工作規劃／交接單】\n' + boundedPlan + '\n\n請依照規劃執行你有權限處理的部分，逐項回報實際操作、結果與證據。涉及公開發布、客戶聯繫、價格／金流、刪除或敏感資料時先停下等待核准。若無法完成，清楚回報阻礙，不可只回覆收到。';
      const task = await api({ action: 'muse_task', message: handoff, plan: boundedPlan, history: history.concat([{ role: 'assistant', content: 'GPT 工作規劃：\n' + boundedPlan }]) });
      taskId = task.task.id;
      addPending(taskId);
      pushMessage('maomao', 'GPT 已完成規劃並交接給毛毛。任務已進入雲端佇列，等待實際執行與成果回報。', 'cloud_team_handoff_' + taskId);
      if (onStatus) onStatus('executing');
      const result = await waitMuseResult(taskId);
      const terminalStatuses = ['completed','failed','cancelled','needs_approval','blocked'];
      if (result && terminalStatuses.includes(result.status)) {
        const evidence = result.reply || JSON.stringify(result.output || {}, null, 2);
        if (result.hasResult) {
          pushMessage('maomao', '【Muse 執行回報｜' + result.status + '】\\n' + (evidence || '已收到結果紀錄，但沒有可讀取的文字內容。'), 'cloud_team_result_' + taskId);
        } else {
          pushMessage('maomao', '【Muse 任務終止｜' + result.status + '】目前沒有可供驗收的成果紀錄。', 'cloud_team_result_' + taskId);
        }
        removePending(taskId);
        if (result.hasResult) {
          showTyping('gpt');
          try {
            if (onStatus) onStatus('reviewing');
            const review = await askGptForTeam(
              '請獨立驗收，對照原始需求、GPT規劃與Muse實際回報，逐項判斷已完成／部分完成／未完成；引用回報證據，列出缺漏、風險及下一步。只有狀態 completed 且證據支持的項目才可標示完成。若狀態是 failed、cancelled、needs_approval 或 blocked，必須保留失敗／取消／待核准／暫停狀態，不得宣稱結案。\\n\\n原始需求：' + messageForAi + '\\n\\nGPT規劃：\\n' + boundedPlan + '\\n\\nMuse任務狀態：' + result.status + '\\nMuse實際成果：\\n' + evidence,
              history.concat([{ role: 'assistant', content: 'GPT工作規劃：\\n' + boundedPlan }, { role: 'assistant', content: 'Muse實際成果：\\n' + evidence }])
            );
            pushMessage('gpt', '【GPT 成果驗收】\\n' + review, 'cloud_team_review_' + taskId);
            poseDone('gpt');
          } catch (e) {
            console.warn('[美瑀SPA GPT review]', e);
            // GPT 不在時不回覆闆娘；成果狀態仍由下方標示為未驗收。
          } finally { hideTyping('gpt'); }
        }
        if (result.status === 'needs_approval') showTaskReview(taskId, result.status, result.hasResult);
        if (onStatus) onStatus(result.status === 'completed' && result.hasResult ? 'done' : result.status === 'completed' ? 'unverified' : 'pending');
      } else {
        resumePendingMuseTasks();
        pushMessage('maomao', '目前尚未取得可驗收的最終成果。任務狀態：' + (result && result.status ? result.status : 'unknown') + '。系統會繼續追蹤，不會先宣稱完成。', 'cloud_team_wait_' + taskId);
        if (onStatus) onStatus('pending');
      }
      return true;
    } catch (e) {
      pushMessage('maomao', 'Muse 交接或執行追蹤失敗：' + e.message);
      if (onStatus) onStatus('failed');
      return false;
    } finally { hideTyping('maomao'); }
  }
  async function sendToMaomao(messageForAi, history, onStatus) {
    showTyping('maomao');
    try {
      if (onStatus) onStatus('working');
      const task = await api({ action: 'muse_task', message: messageForAi, history });
      addPending(task.task.id);
      pushMessage('maomao', '收到闆娘 🤍 任務已送到毛毛這邊排隊，處理好會直接回覆在這裡。');
      if (onStatus) onStatus('queued');
      const result = await waitMuseResult(task.task.id);
      if (result && result.completed) {
        removePending(task.task.id);
        const content = result.reply || JSON.stringify(result.output || {}, null, 2);
        pushMessage('maomao', content || '毛毛已完成任務，請查看工作紀錄。', 'cloud_task_' + task.task.id);
        poseDone('maomao');
        if (onStatus) onStatus('done');
      } else if (result && ['needs_approval', 'blocked'].includes(result.status)) {
        showTaskReview(task.task.id, result.status, result.hasResult);
        resumePendingMuseTasks();
        if (onStatus) onStatus('pending');
      } else {
        // 還沒完成就交給背景檢查，完成後自動顯示，不用重新整理。
        resumePendingMuseTasks();
        if (onStatus) onStatus('pending');
      }
      return true;
    } catch (e) {
      pushMessage('maomao', '毛毛連線暫時沒有完成：' + e.message);
      if (onStatus) onStatus('failed');
      return false;
    } finally {
      hideTyping('maomao');
    }
  }

  // 酷企鵝專家（Gemini）：後台未直連，由毛毛轉送並把專家意見帶回辦公室
  async function sendToGemini(message, history, photo) {
    showTyping('gemini');
    status(photo ? '專家：分析照片中…' : '專家：思考中…');
    const instruction = '【給酷企鵝專家的請求】闆娘在辦公室選了「酷企鵝專家」（Gemini 專家席：第二意見、挑毛病、照片分析）。'
      + '請毛毛把下面問題' + (photo ? '與照片' : '') + '轉送 Gemini 專家取得意見，再以專家身分回覆辦公室。'
      + '回覆第一行必須是「【酷企鵝專家回覆】」，之後是專家意見全文（繁體中文），不要加毛毛自己的評論，不要宣稱專家已直連辦公室。'
      + (photo ? '照片資料在下方標記之間，是壓縮過的圖片資料：請先從任務完整內容取出（清單預覽可能截斷，必要時查資料庫任務全文），解碼存成圖片檔後送 Gemini 分析；不要把顧客資料送去分析，若照片看起來是顧客資料請停下回報闆娘。' : '')
      + '\n\n闆娘的問題：' + (message || (photo ? '請分析這張照片，給我第二意見。' : ''))
      + (photo ? '\n\n【照片資料開始】\n' + photo.dataUrl + '\n【照片資料結束】' : '');
    try {
      const task = await api({ action: 'muse_task', message: instruction, history });
      addPending(task.task.id, 'gemini');
      pushMessage('gemini', photo ? '照片收到，我看一下。毛毛轉送給我分析中，做好直接回覆在這裡。' : '收到，我想一下。毛毛轉送中，做好直接回覆在這裡。');
      const result = await waitMuseResult(task.task.id);
      if (result && result.completed) {
        removePending(task.task.id);
        const content = stripKuPrefix(result.reply || JSON.stringify(result.output || {}, null, 2));
        pushMessage('gemini', content || '我看完了，但沒有產生可讀取的意見，請再問一次。', 'cloud_task_' + task.task.id);
        poseDone('gemini');
        status('專家：已回覆 ✓');
      } else if (result && ['needs_approval', 'blocked'].includes(result.status)) {
        showTaskReview(task.task.id, result.status, result.hasResult);
        resumePendingMuseTasks();
        status('專家：待確認');
      } else {
        resumePendingMuseTasks();
        status('專家：分析中…');
      }
      return true;
    } catch (e) {
      pushMessage('gemini', '轉送沒有完成：' + e.message + '。請再送一次，或先跟毛毛說。');
      status('專家：待確認');
      return false;
    } finally {
      hideTyping('gemini');
    }
  }

  async function sendMessage() {
    const input = $('chatInput');
    const message = input && input.value.trim();
    const photo = pendingPhoto;
    if (!message && !photo) return;
    if (!session) { openLogin(); hint('請先登入，登入後即可使用真正的 AI 與雲端同步。'); return; }
    input.value = '';
    sendBusy = true;
    const quote = window.__takeQuote ? window.__takeQuote() : undefined;
    const displayMessage = photo ? ((message ? message + '\n' : '') + '（傳了一張照片給酷企鵝專家分析）') : message;
    pushMessage('me', displayMessage, undefined, quote);
    if (photo) {
      const mine = (state.chat || [])[(state.chat || []).length - 1];
      if (mine && mine.from === 'me') { mine.image = photo.thumb; renderChat(); saveNow(true); }
      clearPendingPhoto();
    }
    const target = photo ? 'gemini' : ($('aiOfficeTarget') ? $('aiOfficeTarget').value : selectedAgent);
    const clientMessageId = 'owner_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 9);
    const messageForAi = quote ? ('闆娘回覆' + quote.fromName + '的這則：「' + quote.text + '」\n闆娘說：' + displayMessage) : displayMessage;
    try { await api({ action: 'chat_send', message: messageForAi, client_message_id: clientMessageId, target, quote }); }
    catch (e) { showToast('訊息已顯示，但雲端訊息保存失敗：' + e.message, 6500); }
    selectedAgent = target;
    try { localStorage.setItem('aiOfficeChatTarget', target); } catch (_) {}
    const history = historyForApi();
    if (target === 'all') {
      const labels = { planning: 'GPT 規劃中…', dispatching: '交接 Muse 中…', executing: 'Muse 執行中…', reviewing: 'GPT 驗收中…', done: '協作完成 ✓', unverified: '成果缺少證據，未通過驗收', pending: '任務仍在追蹤中', failed: '協作流程中斷' };
      status('全AI：' + labels.planning);
      const ok = await sendCollaborativeTeam(messageForAi, history, stage => status('全AI：' + (labels[stage] || '協作處理中…')));
      if (!ok) status('全AI：協作流程未完成');
    } else if (target === 'gemini') {
      await sendToGemini(message, history, photo);
    } else if (target === 'gpt') {
      status('GPT：思考中…');
      const ok = await sendToGpt(messageForAi, history, null);
      status(ok ? 'GPT：已連線 ✓' : 'GPT：暫時不在');
    } else {
      status('毛毛：任務派送中…');
      const ok = await sendToMaomao(messageForAi, history, s2 => {
        if (s2 === 'queued') status('毛毛：處理中…');
        else if (s2 === 'done') status('毛毛：已回報 ✓');
        else if (s2 === 'pending') status('毛毛：排隊處理中…');
      });
      if (!ok) status('毛毛：待確認');
    }
    saveNow(true);
    await syncIfChanged();
    sendBusy = false;
  }

  async function waitMuseResult(taskId) {
    for (let i = 0; i < 36; i++) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      try {
        const result = await api({ action: 'muse_task_status', task_id: taskId });
        if (result.task && ['completed','failed','cancelled','needs_approval','blocked'].includes(result.task.status)) {
          const text = (result.results || []).map(x => {
            const c = x.content;
            return typeof c === 'string' ? c : JSON.stringify(c);
          }).join('\n');
          const output = result.task.output_payload || {};
          return { completed: result.task.status === 'completed', status: result.task.status, hasResult: (result.results || []).length > 0 || Object.keys(output).length > 0, reply: text || output.reply || output.text || '', output };
        }
      } catch (e) { console.warn('[Muse task poll]', e); }
    }
    try {
      const latest = await api({ action: 'muse_task_status', task_id: taskId });
      return { completed: false, status: latest && latest.task ? latest.task.status : 'unknown' };
    } catch (_) {
      return { completed: false, status: 'unknown' };
    }
  }

  function interceptChat() {
    document.addEventListener('click', e => {
      const btn = e.target && e.target.closest && e.target.closest('#chatSend');
      if (!btn) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      sendMessage();
    }, true);
    document.addEventListener('keydown', e => {
      if (e.target && e.target.id === 'chatInput' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
        sendMessage();
      }
    }, true);
  }

  addAgentSelector();
  init().catch(e => {
    status('雲端：載入失敗');
    console.error('[美瑀SPA cloud init]', e);
    openLogin();
    hint('登入服務載入失敗：' + (e && e.message ? e.message : '請檢查網路後重新整理頁面。') + ' 若一直失敗，請重新整理後再寄送登入連結。');
  });
})();