/* 主应用逻辑 */
(() => {
  const $ = id => document.getElementById(id);
  const state = {
    month: U.monthKey(U.today()), bills: [], categories: [], accounts: [],
    budgetTotal: 0, categoryBudgets: {}, recurring: [],
    entryType: 'expense', entryCategory: '', entryImage: null,
    ocrResults: [], editId: null, installPrompt: null,
    authMode: 'login', cloudStatus: null, pushPayload: null,
    flowType: 'expense', flowCategory: '', calcExpr: '', calcDate: '', calcAccount: ''
  };

  async function loadSettings() {
    state.categories = await DB.getSetting('categories', U.CATEGORIES);
    // 版本升级：把新增的默认分类补进已有用户的字典，不改动原有项
    const known = new Set(state.categories.map(c => c.name));
    const missing = U.CATEGORIES.filter(c => !known.has(c.name));
    if (missing.length) {
      state.categories = state.categories.concat(missing);
      await DB.setSetting('categories', state.categories);
    }
    state.accounts = await DB.getSetting('accounts', U.ACCOUNTS);
    state.budgetTotal = await DB.getSetting('budgetTotal', 0);
    state.categoryBudgets = await DB.getSetting('categoryBudgets', {});
    state.recurring = await DB.getRecurring();
  }

  async function refresh() {
    state.bills = await DB.getAllBills();
    renderHome(); renderEntry(); renderBills(); renderReports(); renderDrawer();
    await renderMe();
  }

  function showPage(page) {
    document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.page === page));
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function go(page) {
    if (page === 'entry') { openEntryFlow(); return; }
    showPage(page);
  }

  /* ---------- 首页 ---------- */
  function renderHome() {
    $('currentMonth').textContent = U.monthLabel(state.month);
    $('summaryMonthLabel').textContent = U.monthLabel(state.month);
    const list = state.bills.filter(b => U.monthKey(b.date) === state.month);
    const expense = list.filter(b => b.type === 'expense').reduce((s, b) => s + Number(b.amount || 0), 0);
    const income = list.filter(b => b.type === 'income').reduce((s, b) => s + Number(b.amount || 0), 0);
    $('expenseValue').textContent = `¥${U.money(expense)}`;
    $('incomeValue').textContent = `¥${U.money(income)}`;
    $('balanceValue').textContent = U.money(income - expense);

    const budgets = [];
    if (state.budgetTotal > 0) budgets.push({ name: '总预算', used: expense, total: Number(state.budgetTotal) });
    Object.entries(state.categoryBudgets || {}).forEach(([name, total]) => {
      if (Number(total) > 0) budgets.push({ name, used: list.filter(b => b.type === 'expense' && b.category === name).reduce((s, b) => s + Number(b.amount || 0), 0), total: Number(total) });
    });
    $('budgetOverview').innerHTML = budgets.length
      ? budgets.map(b => {
        const pct = Math.round(b.used / b.total * 100);
        const cls = pct > 100 ? 'over' : pct > 80 ? 'warn' : '';
        return `<div class="budget-item"><div class="budget-line"><span>${U.esc(b.name)}</span><b>¥${U.money(b.used)} / ¥${U.money(b.total)} · ${pct}%</b></div><div class="budget-track"><div class="budget-fill ${cls}" style="width:${Math.min(100, pct)}%"></div></div></div>`;
      }).join('')
      : '<p class="budget-empty">尚未设置预算，点击「设置」添加月度或分类预算。</p>';

    const recent = [...state.bills].sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.id).localeCompare(String(a.id))).slice(0, 6);
    $('recentBills').innerHTML = recent.length ? recent.map(billRow).join('') : '<div class="empty">还没有账单，先记一笔吧</div>';

    $('recurringOverview').innerHTML = state.recurring.length
      ? state.recurring.map(r => `<div class="manage-row"><span>${U.esc(r.name)} · ¥${U.money(r.amount)} / ${r.day || 1}日</span><span class="muted small">每月</span></div>`).join('')
      : '<div class="empty">暂无周期记账，可在设置中添加</div>';
  }

  function billRow(b) {
    const c = U.cat(b.category, b.type);
    const sign = b.type === 'income' ? '+' : b.type === 'transfer' ? '' : '-';
    const cls = b.type === 'income' ? 'income' : 'expense';
    return `<div class="bill-item" data-edit="${U.esc(b.id)}">
      <div class="bill-cat" style="background:${c.color}22;color:${c.color}">${U.esc(c.icon)}</div>
      <div class="bill-info"><strong>${U.esc(b.note || b.category || '未备注')}</strong><small>${U.esc(b.date)} · ${U.esc(b.account || '')}${b.fromOcr ? ' · OCR' : ''}</small></div>
      <div class="bill-amount ${cls}">${sign}¥${U.money(b.amount)}</div>
      ${b.image ? `<img class="bill-thumb" src="${b.image}" alt="凭证">` : ''}
    </div>`;
  }

  /* ---------- 详细记账 ---------- */
  function renderEntry() {
    const cs = state.categories.filter(c => !c.type || c.type === state.entryType);
    if (!cs.some(c => c.name === state.entryCategory)) state.entryCategory = cs[0]?.name || '其他';
    $('entryCategories').innerHTML = cs.map(c => `<button class="chip ${c.name === state.entryCategory ? 'active' : ''}" data-cat="${U.esc(c.name)}">${U.esc(c.icon)} ${U.esc(c.name)}</button>`).join('');
    $('entryAccount').innerHTML = state.accounts.map(a => `<option>${U.esc(a)}</option>`).join('');
    if (!$('entryDate').value) $('entryDate').value = U.today();
    $('entryImagePreview').innerHTML = state.entryImage ? `<img class="thumb-preview" src="${state.entryImage}" alt="凭证">` : '';
  }

  async function saveEntry() {
    const amount = Number($('entryAmount').value);
    if (!amount || amount <= 0) { U.toast('请输入有效金额'); return; }
    const bill = {
      id: U.uid(), type: state.entryType, amount, category: state.entryCategory,
      account: $('entryAccount').value, date: $('entryDate').value || U.today(),
      note: $('entryNote').value.trim(), image: state.entryImage, fromOcr: false, createdAt: Date.now()
    };
    await DB.addBill(bill);
    $('entryAmount').value = ''; $('entryNote').value = ''; state.entryImage = null;
    await refresh(); U.toast('已保存'); go('home');
  }

  /* ---------- 记一笔：分类选择 + 数字键盘 ---------- */
  function showFlowView(id) {
    document.querySelectorAll('.flow-view').forEach(v => v.classList.toggle('active', v.id === id));
  }
  function openEntryFlow() {
    closeAuth();
    state.flowType = state.entryType === 'transfer' ? 'expense' : state.entryType;
    state.flowCategory = '';
    document.querySelectorAll('[data-ctype]').forEach(b => b.classList.toggle('active', b.dataset.ctype === state.flowType));
    renderCatGrid();
    showFlowView('catView');
    $('entryFlow').classList.remove('hidden');
  }
  function closeEntryFlow() { $('entryFlow').classList.add('hidden'); }
  function renderCatGrid() {
    const cs = state.categories.filter(c => (c.type || 'expense') === state.flowType);
    $('catGrid').innerHTML = cs.map(c => {
      const icon = Icons.svg(c.name) || `<span class="cat-fallback">${U.esc(c.icon || c.name.slice(0, 1))}</span>`;
      return `<button class="cat-cell ${c.name === state.flowCategory ? 'active' : ''}" data-flowcat="${U.esc(c.name)}"><span class="cat-circle">${icon}</span><span>${U.esc(c.name)}</span></button>`;
    }).join('') + `<button class="cat-cell" data-flowsetting="1"><span class="cat-circle">${Icons.svg('设置')}</span><span>设置</span></button>`;
  }
  function openCalc(name) {
    state.flowCategory = name;
    state.calcExpr = '';
    state.calcDate = U.today();
    $('calcNote').value = '';
    $('calcDateInput').value = state.calcDate;
    $('calcDateLabel').textContent = '今天';
    $('calcAccountSelect').innerHTML = state.accounts.map(a => `<option>${U.esc(a)}</option>`).join('');
    const c = U.cat(name, state.flowType);
    $('calcCat').innerHTML = (Icons.svg(name, 20) || U.esc(c.icon || name)) + `<span>${U.esc(name)}</span>`;
    updateAmount();
    showFlowView('calcView');
  }
  function evalExpr(e) {
    if (!e) return 0;
    const parts = String(e).replace(/[+\-]+$/, '').split(/([+-])/).filter(x => x !== '');
    let total = 0, sign = 1;
    for (const p of parts) {
      if (p === '+') sign = 1;
      else if (p === '-') sign = -1;
      else total += sign * (parseFloat(p) || 0);
    }
    return Math.round(total * 100) / 100;
  }
  function updateAmount() {
    const e = state.calcExpr;
    $('calcAmount').textContent = !e ? '0.00'
      : (/[+\-]/.test(e.slice(1)) || /[+\-]$/.test(e)) ? U.money(evalExpr(e)) : e;
  }
  function pressKey(k) {
    const e = state.calcExpr;
    if (k === 'back') state.calcExpr = e.slice(0, -1);
    else if (k === 'today') {
      state.calcDate = U.today(); $('calcDateInput').value = state.calcDate;
      $('calcDateLabel').textContent = '今天'; U.toast('日期已设为今天');
    }
    else if (k === 'done') { saveCalc(); return; }
    else if (/^[0-9]$/.test(k)) {
      const seg = e.split(/[+-]/).pop();
      if (seg.includes('.') && seg.length - seg.indexOf('.') > 2) return;
      if (!seg && k === '0') return;
      state.calcExpr = seg === '0' ? e.slice(0, -1) + k : e + k;
    }
    else if (k === '.') {
      const seg = e.split(/[+-]/).pop();
      if (seg.includes('.')) return;
      state.calcExpr = e ? e + '.' : '0.';
    }
    else if (k === '+' || k === '-') {
      if (!e) return;
      if (/[+\-]$/.test(e)) state.calcExpr = e.slice(0, -1) + k;
      else if (/\.$/.test(e)) return;
      else state.calcExpr = e + k;
    }
    updateAmount();
  }
  async function saveCalc() {
    const amount = evalExpr(state.calcExpr);
    if (!amount || amount <= 0) { U.toast('请输入有效金额'); return; }
    await DB.addBill({
      id: U.uid(), type: state.flowType, amount, category: state.flowCategory,
      account: $('calcAccountSelect').value || state.accounts[0] || '现金',
      date: $('calcDateInput').value || state.calcDate || U.today(),
      note: $('calcNote').value.trim(), image: null, fromOcr: false, createdAt: Date.now()
    });
    closeEntryFlow();
    await refresh(); U.toast('已保存'); go('home');
  }
  function openDetailFromFlow() {
    const amount = evalExpr(state.calcExpr), note = $('calcNote').value.trim();
    const date = $('calcDateInput').value || U.today();
    closeEntryFlow();
    state.entryType = state.flowType; state.entryCategory = state.flowCategory;
    document.querySelectorAll('.type-btn[data-type]').forEach(b => b.classList.toggle('active', b.dataset.type === state.entryType));
    renderEntry();
    if (amount) $('entryAmount').value = amount;
    $('entryNote').value = note; $('entryDate').value = date;
    showPage('entry');
  }

  /* ---------- OCR ---------- */
  function renderOcrResults() {
    const box = $('ocrResults');
    if (!state.ocrResults.length) { box.innerHTML = ''; return; }
    box.innerHTML = state.ocrResults.map((r, i) => {
      const p = r.parsed;
      const dup = state.bills.some(b => b.date === p.date && Math.abs(Number(b.amount) - Number(p.amount || 0)) < 0.01 &&
        (b.note || '').includes((p.merchant || '').slice(0, 3)) && (p.merchant || '').length > 1);
      return `<div class="ocr-result" data-ocr="${i}">
        <div class="ocr-result-head"><span>第 ${i + 1} 张 · ${U.esc(r.fileName || '图片')}</span><span>${p.confidence >= 0.9 ? '识别较完整' : '请核对'}</span></div>
        <img class="ocr-thumb" src="${r.preview}" alt="小票预览">
        ${dup ? '<div class="ocr-warn">检测到疑似重复账单，确认前请核对是否已入账</div>' : ''}
        <div class="ocr-fields">
          <div class="form-group"><label>商户 / 备注</label><input data-field="merchant" value="${U.esc(p.merchant)}" placeholder="商户名称"></div>
          <div class="form-group"><label>金额（¥）</label><input data-field="amount" type="number" step="0.01" value="${p.amount != null ? p.amount : ''}"></div>
          <div class="form-group"><label>日期</label><input data-field="date" type="date" value="${U.esc(p.date)}"></div>
          <div class="form-group"><label>分类</label><select data-field="category">${state.categories.filter(c => c.type === 'expense').map(c => `<option ${c.name === p.category ? 'selected' : ''}>${U.esc(c.name)}</option>`).join('')}</select></div>
        </div>
        ${p.items.length ? `<div class="ocr-items"><div style="margin-bottom:4px">识别到 ${p.items.length} 项明细</div>${p.items.slice(0, 8).map(it => `<div class="ocr-item"><span>${U.esc(it.name)}</span><span>¥${U.money(it.amount)}</span></div>`).join('')}${p.items.length > 8 ? `<div class="ocr-item"><span>…等 ${p.items.length} 项</span></div>` : ''}</div>` : ''}
        <label class="check-line"><input type="checkbox" data-field="include" checked> 确认入账这一笔</label>
        <div class="ocr-actions"><button class="btn danger" data-action="discard">丢弃</button><button class="btn primary" data-action="saveone">仅保存此笔</button></div>
      </div>`;
    }).join('') + `<button class="btn primary block" id="saveAllOcr">确认入账全部（${state.ocrResults.length} 笔）</button>`;
    const saveAll = $('saveAllOcr');
    if (saveAll) saveAll.onclick = () => saveOcrResults(true);
  }

  function readOcrFields() {
    document.querySelectorAll('.ocr-result').forEach((card, i) => {
      card.querySelectorAll('[data-field]').forEach(el => {
        const key = el.dataset.field;
        if (key === 'include') state.ocrResults[i].include = el.checked;
        else state.ocrResults[i].parsed[key] = key === 'amount' ? Number(el.value) : el.value;
      });
    });
  }

  async function saveOcrResults(onlySelected) {
    readOcrFields();
    let count = 0;
    for (const r of state.ocrResults) {
      if (onlySelected && !r.include) continue;
      const p = r.parsed;
      if (!p.amount || p.amount <= 0) continue;
      const rid = U.uid();
      await DB.addBill({ id: U.uid(), type: 'expense', amount: p.amount, category: p.category || '超市', account: state.accounts[0] || '现金', date: p.date || U.today(), note: p.merchant || '小票消费', image: r.preview, fromOcr: true, receiptId: rid, createdAt: Date.now() });
      await DB.addReceipt({ id: rid, image: r.preview, text: p.raw, parsed: p, createdAt: Date.now() });
      count++;
    }
    state.ocrResults = [];
    $('ocrResults').innerHTML = '';
    await refresh();
    U.toast(count ? `已入账 ${count} 笔` : '没有可入账的记录');
    if (count) go('home');
  }

  async function handleOcrFiles(files) {
    if (!files || !files.length) return;
    $('ocrProgress').classList.remove('hidden');
    const bar = $('ocrProgressBar'), txt = $('ocrProgressText'), pct = $('ocrPercent');
    try {
      const results = await OCR.recognizeFiles(files, (status, p) => {
        txt.textContent = status;
        const v = Math.round(p * 100);
        bar.style.width = `${v}%`; pct.textContent = `${v}%`;
      });
      state.ocrResults = results;
      renderOcrResults();
      U.toast(`识别完成 ${results.length} 张`);
    } catch (e) {
      U.toast(e.message || '识别失败，请手动记账');
    } finally {
      $('ocrProgress').classList.add('hidden');
      $('ocrFiles').value = '';
    }
  }

  /* ---------- 账单 ---------- */
  function renderBills() {
    const kw = ($('billSearch').value || '').trim().toLowerCase();
    const type = $('billType').value;
    const list = state.bills.filter(b => {
      if (type !== 'all' && b.type !== type) return false;
      if (!kw) return true;
      return `${b.note || ''}${b.category || ''}${b.account || ''}`.toLowerCase().includes(kw);
    }).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.id).localeCompare(String(a.id)));
    let html = '', lastDay = '';
    for (const b of list) {
      if (b.date !== lastDay) { html += `<div class="day-title">${U.esc(b.date)}</div>`; lastDay = b.date; }
      html += billRow(b);
    }
    $('billList').innerHTML = html || '<div class="empty">没有符合条件的账单</div>';
  }

  function openEdit(id) {
    const b = state.bills.find(x => x.id === id);
    if (!b) return;
    state.editId = id;
    $('editNote').value = b.note || '';
    $('editAmount').value = b.amount;
    $('editDate').value = b.date;
    $('editCategory').innerHTML = state.categories.map(c => `<option ${c.name === b.category ? 'selected' : ''}>${U.esc(c.name)}</option>`).join('');
    $('editMask').classList.remove('hidden');
  }
  async function saveEdit() {
    const b = state.bills.find(x => x.id === state.editId);
    if (!b) return;
    b.note = $('editNote').value.trim();
    b.amount = Number($('editAmount').value) || b.amount;
    b.date = $('editDate').value || b.date;
    b.category = $('editCategory').value;
    await DB.addBill(b);
    $('editMask').classList.add('hidden');
    await refresh(); U.toast('已更新');
  }

  /* ---------- 报表 ---------- */
  function renderReports() {
    $('reportMonthLabel').textContent = U.monthLabel(state.month);
    const list = state.bills.filter(b => U.monthKey(b.date) === state.month && b.type === 'expense');
    const byCat = {};
    list.forEach(b => { byCat[b.category] = (byCat[b.category] || 0) + Number(b.amount || 0); });
    const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    const total = entries.reduce((s, e) => s + e[1], 0);
    const palette = ['#5E9BE8', '#7CBBFF', '#9CCFFF', '#B8DBFF', '#8FB4E8', '#6BA9F0', '#7FB6E8', '#6E9FD8', '#C6E2FF', '#A5C6EE'];
    if (total > 0) {
      let acc = 0;
      const segs = entries.map(([name, val], i) => {
        const from = acc / total * 360; acc += val;
        const color = palette[i % palette.length];
        return `${color} ${from}deg ${acc / total * 360}deg`;
      });
      $('donutChart').style.background = `conic-gradient(${segs.join(',')})`;
      $('donutChart').innerHTML = `<div class="donut-center">总支出<br><b style="font-size:14px;color:#2C4463">¥${U.money(total)}</b></div>`;
      $('donutLegend').innerHTML = entries.slice(0, 6).map(([name, val], i) => `<div class="legend-row"><i class="legend-dot" style="background:${palette[i % palette.length]}"></i><span>${U.esc(name)}</span><b>¥${U.money(val)}</b></div>`).join('');
    } else {
      $('donutChart').style.background = '#F0F6FD';
      $('donutChart').innerHTML = '<div class="donut-center">暂无支出</div>';
      $('donutLegend').innerHTML = '<span class="muted small">该月还没有支出记录</span>';
    }

    const months = Array.from({ length: 6 }, (_, i) => U.shiftMonth(state.month, i - 5));
    const data = months.map(m => {
      const bs = state.bills.filter(b => U.monthKey(b.date) === m);
      return { m, out: bs.filter(b => b.type === 'expense').reduce((s, b) => s + Number(b.amount || 0), 0), in: bs.filter(b => b.type === 'income').reduce((s, b) => s + Number(b.amount || 0), 0) };
    });
    const max = Math.max(1, ...data.flatMap(d => [d.out, d.in]));
    $('trendBars').innerHTML = data.map(d => `<div class="bar-col"><div class="bar-stack"><div class="bar-in" style="height:${Math.max(2, d.in / max * 110)}px"></div><div class="bar-out" style="height:${Math.max(2, d.out / max * 110)}px"></div></div><div class="bar-label">${d.m.slice(5)}月</div></div>`).join('');
    $('categoryRank').innerHTML = entries.length ? entries.slice(0, 8).map(([name, val], i) => `<div class="rank-row"><span class="rank-name">${U.esc(name)}</span><span class="rank-bar"><i class="rank-fill" style="width:${val / entries[0][1] * 100}%;display:block"></i></span><span class="rank-val">¥${U.money(val)}</span></div>`).join('') : '<div class="empty">暂无数据</div>';
  }

  /* ---------- 我的 / 账号与云同步 ---------- */
  async function renderMe() {
    const u = Cloud.user();
    $('authBox').classList.toggle('hidden', !!u);
    $('profileBox').classList.toggle('hidden', !u);
    if (!u) return;
    const display = u.nickname || u.username;
    $('profileNick').textContent = display;
    $('profileUser').textContent = '@' + u.username;
    $('profileAvatar').textContent = display.slice(0, 1).toUpperCase();
    $('statBills').textContent = state.bills.length;
    $('statReceipts').textContent = (await DB.getAllReceipts()).length;
    try {
      const s = await Cloud.status();
      state.cloudStatus = s;
      $('statCloud').textContent = Object.values(s.counts).reduce((a, b) => a + b, 0);
      const fmt = v => new Date(v).toLocaleString('zh-CN', { hour12: false });
      $('syncSummary').textContent =
        `上次推送：${s.lastPushAt ? fmt(s.lastPushAt) : '从未'} · 累计 ${s.pushCount} 次` +
        (s.lastPullAt ? ` · 上次恢复：${fmt(s.lastPullAt)}` : '');
    } catch (e) {
      $('statCloud').textContent = '—';
      $('syncSummary').textContent = '云端状态读取失败：' + e.message;
    }
  }

  /* ---------- 启动登录校验 / 认证弹窗 ---------- */
  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll('[data-auth]').forEach(b => b.classList.toggle('active', b.dataset.auth === mode));
    $('nickGroup').classList.toggle('hidden', mode !== 'register');
    $('authSubmit').textContent = mode === 'register' ? '注册并登录' : '登录';
    $('authModalTitle').textContent = mode === 'register' ? '注册账号' : '账号登录';
    $('authPass').setAttribute('autocomplete', mode === 'register' ? 'new-password' : 'current-password');
  }
  function openAuth(mode) {
    setAuthMode(mode || 'login');
    $('authPass').value = '';
    $('authMask').classList.remove('hidden');
  }
  function closeAuth() { $('authMask').classList.add('hidden'); }
  function closeGate(showTip) {
    $('gateMask').classList.add('hidden');
    if (showTip) U.toast('已进入本机试用模式，可随时在「我的」中登录');
  }
  async function checkSession() {
    if (!Cloud.token() || !Cloud.user()) { $('gateMask').classList.remove('hidden'); return; }
    try {
      await Promise.race([
        Cloud.me(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
      ]);
      $('gateMask').classList.add('hidden');
    } catch (e) {
      // 离线时保留会话放行；服务端明确判定会话失效（401）时云客户端已清空 token
      if (!Cloud.token()) {
        $('gateMask').classList.remove('hidden');
        U.toast('登录已失效，请重新登录');
      } else {
        $('gateMask').classList.add('hidden');
      }
    }
  }

  async function submitAuth() {
    const username = $('authUser').value.trim();
    const password = $('authPass').value;
    if (!username || !password) { U.toast('请填写用户名和密码'); return; }
    const btn = $('authSubmit');
    btn.disabled = true; btn.textContent = '处理中…';
    try {
      if (state.authMode === 'register') {
        await Cloud.register(username, password, $('authNick').value.trim());
        U.toast('注册成功，已登录');
      } else {
        await Cloud.login(username, password);
        U.toast('登录成功');
      }
      $('authPass').value = '';
      const stayMe = $('page-me').classList.contains('active');
      closeAuth(); closeGate();
      await refresh();
      if (!stayMe) go('home');
    } catch (e) {
      U.toast(e.message || '操作失败');
    } finally {
      btn.disabled = false;
      btn.textContent = state.authMode === 'register' ? '注册并登录' : '登录';
    }
  }

  async function openPushConfirm() {
    if (!Cloud.user()) { U.toast('请先登录'); return; }
    const data = await DB.exportAll();
    state.pushPayload = data;
    const u = Cloud.user();
    $('pushSummary').innerHTML = `即将把 <b>${data.bills.length}</b> 笔账单、<b>${data.receipts.length}</b> 张小票凭证、<b>${data.recurring.length}</b> 条周期记账和分类/预算设置，保存到账号 <b>${U.esc(u.nickname || u.username)}</b> 的名下。`;
    $('pushWarning').textContent = $('syncReplace').checked
      ? '覆盖模式：云端将删除本机已不存在的记录，此操作不可恢复。'
      : '合并模式：相同 ID 的记录会被更新，云端其他记录保留；本机数据不会被删除。';
    $('pushMask').classList.remove('hidden');
  }

  async function confirmPush() {
    const btn = $('confirmPush');
    btn.disabled = true; btn.textContent = '推送中…';
    try {
      const res = await Cloud.push(state.pushPayload, $('syncReplace').checked);
      $('pushMask').classList.add('hidden');
      U.toast(`已保存 ${res.saved} 条${res.deleted ? `，清理 ${res.deleted} 条` : ''}`);
      await refresh();
    } catch (e) {
      U.toast('推送失败：' + e.message);
    } finally {
      btn.disabled = false; btn.textContent = '确认推送';
    }
  }

  async function pullCloud() {
    if (!Cloud.user()) { U.toast('请先登录'); return; }
    if (!confirm('从云端恢复会把云端数据合并到本机（相同 ID 覆盖），继续吗？')) return;
    try {
      const data = await Cloud.pull();
      await DB.importAll(data);
      await loadSettings(); await refresh();
      U.toast(`已恢复 ${data.bills.length} 笔账单`);
    } catch (e) {
      U.toast('恢复失败：' + e.message);
    }
  }

  /* ---------- 设置抽屉 ---------- */
  function openDrawer() { $('drawer').classList.add('open'); $('drawerMask').style.display = 'block'; }
  function closeDrawer() { $('drawer').classList.remove('open'); $('drawerMask').style.display = 'none'; }

  function renderDrawer() {
    $('budgetTotal').value = state.budgetTotal || '';
    $('budgetCategoryList').innerHTML = state.categories.filter(c => c.type === 'expense').map(c => `<div class="inline-form" style="margin-top:8px"><label style="flex:1;margin:0;color:#2C4463;font-size:13px">${U.esc(c.name)}</label><input type="number" min="0" step="1" data-bcat="${U.esc(c.name)}" value="${state.categoryBudgets[c.name] || ''}" placeholder="不限" style="width:100px"></div>`).join('');
    $('categoryManage').innerHTML = state.categories.map((c, i) => `<div class="manage-row"><span>${U.esc(c.icon)} ${U.esc(c.name)} <span class="muted small">${c.type === 'income' ? '收入' : '支出'}</span></span><button class="mini-del" data-delcat="${i}">删除</button></div>`).join('');
    $('accountManage').innerHTML = state.accounts.map((a, i) => `<div class="manage-row"><span>${U.esc(a)}</span><button class="mini-del" data-delacc="${i}">删除</button></div>`).join('');
    $('recurringManage').innerHTML = state.recurring.length ? state.recurring.map(r => `<div class="manage-row"><span>${U.esc(r.name)} · ¥${U.money(r.amount)}</span><button class="mini-del" data-delrec="${U.esc(r.id)}">删除</button></div>`).join('') : '<div class="empty small">暂无</div>';
  }

  async function saveBudget() {
    state.budgetTotal = Number($('budgetTotal').value) || 0;
    document.querySelectorAll('[data-bcat]').forEach(el => {
      const v = Number(el.value) || 0;
      if (v > 0) state.categoryBudgets[el.dataset.bcat] = v; else delete state.categoryBudgets[el.dataset.bcat];
    });
    await DB.setSetting('budgetTotal', state.budgetTotal);
    await DB.setSetting('categoryBudgets', state.categoryBudgets);
    state.month = U.monthKey(U.today());
    await refresh(); U.toast('预算已保存');
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function exportJson() {
    const data = await DB.exportAll();
    download(`ledger-backup-${U.today()}.json`, JSON.stringify(data, null, 2), 'application/json');
    U.toast('已导出 JSON');
  }
  async function exportCsv() {
    const rows = [['日期', '类型', '分类', '支付方式', '备注', '金额', '来源']];
    [...state.bills].sort((a, b) => (a.date || '').localeCompare(b.date || '')).forEach(b => rows.push([b.date, b.type, b.category, b.account, b.note || '', b.amount, b.fromOcr ? '小票OCR' : '手动']));
    const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    download(`ledger-bills-${U.today()}.csv`, csv, 'text/csv;charset=utf-8');
    U.toast('已导出 CSV');
  }

  /* ---------- 事件绑定 ---------- */
  function bind() {
    document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    document.querySelectorAll('.tab').forEach(t => t.onclick = () => go(t.dataset.page));
    $('btnSettings').onclick = openDrawer;
    $('closeDrawer').onclick = closeDrawer;
    $('drawerMask').onclick = closeDrawer;
    $('prevMonth').onclick = async () => { state.month = U.shiftMonth(state.month, -1); await refresh(); };
    $('nextMonth').onclick = async () => { state.month = U.shiftMonth(state.month, 1); await refresh(); };

    document.querySelectorAll('.type-btn[data-type]').forEach(b => b.onclick = () => {
      document.querySelectorAll('.type-btn[data-type]').forEach(x => x.classList.toggle('active', x === b));
      state.entryType = b.dataset.type; state.entryCategory = ''; renderEntry();
    });
    $('entryCategories').onclick = e => {
      const b = e.target.closest('[data-cat]'); if (!b) return;
      state.entryCategory = b.dataset.cat; renderEntry();
    };
    $('entryImage').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      OCR.preprocess(f).then(r => { state.entryImage = r.preview; renderEntry(); });
    };
    $('saveEntry').onclick = saveEntry;

    $('ocrFiles').onchange = e => handleOcrFiles(e.target.files);
    $('ocrResults').addEventListener('click', e => {
      const btn = e.target.closest('[data-action]'); if (!btn) return;
      const idx = Number(btn.closest('.ocr-result').dataset.ocr);
      readOcrFields();
      if (btn.dataset.action === 'discard') { state.ocrResults.splice(idx, 1); renderOcrResults(); }
      else saveOne(idx);
    });
    $('billSearch').oninput = renderBills;
    $('billType').onchange = renderBills;
    $('billList').onclick = e => { const b = e.target.closest('[data-edit]'); if (b) openEdit(b.dataset.edit); };
    $('closeEdit').onclick = () => $('editMask').classList.add('hidden');
    $('editMask').onclick = e => { if (e.target === $('editMask')) $('editMask').classList.add('hidden'); };
    $('saveEdit').onclick = saveEdit;

    $('saveBudget').onclick = saveBudget;
    $('addCategory').onclick = async () => {
      const name = $('newCategoryName').value.trim(); if (!name) return;
      if (state.categories.some(c => c.name === name)) { U.toast('分类已存在'); return; }
      state.categories.push({ name, icon: name.slice(0, 1), color: '#9CCFFF', type: 'expense' });
      await DB.setSetting('categories', state.categories);
      $('newCategoryName').value = ''; await refresh(); U.toast('已添加');
    };
    $('categoryManage').onclick = async e => {
      const b = e.target.closest('[data-delcat]'); if (!b) return;
      const c = state.categories[Number(b.dataset.delcat)];
      if (state.bills.some(x => x.category === c.name)) { U.toast('该分类已有账单，不能删除'); return; }
      state.categories.splice(Number(b.dataset.delcat), 1);
      await DB.setSetting('categories', state.categories); await refresh();
    };
    $('addAccount').onclick = async () => {
      const name = $('newAccountName').value.trim(); if (!name) return;
      if (state.accounts.includes(name)) { U.toast('支付方式已存在'); return; }
      state.accounts.push(name); await DB.setSetting('accounts', state.accounts);
      $('newAccountName').value = ''; await refresh();
    };
    $('accountManage').onclick = async e => {
      const b = e.target.closest('[data-delacc]'); if (!b) return;
      state.accounts.splice(Number(b.dataset.delacc), 1);
      await DB.setSetting('accounts', state.accounts); await refresh();
    };
    $('addRecurring').onclick = async () => {
      const name = $('recurName').value.trim(), amount = Number($('recurAmount').value);
      if (!name || !amount) return;
      await DB.addRecurring({ id: U.uid(), name, amount, day: new Date().getDate() });
      $('recurName').value = ''; $('recurAmount').value = '';
      state.recurring = await DB.getRecurring(); await refresh();
    };
    $('recurringManage').onclick = async e => {
      const b = e.target.closest('[data-delrec]'); if (!b) return;
      await DB.deleteRecurring(b.dataset.delrec);
      state.recurring = await DB.getRecurring(); await refresh();
    };
    $('exportJson').onclick = exportJson;
    $('exportCsv').onclick = exportCsv;
    $('importJson').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try { await DB.importAll(JSON.parse(await f.text())); await loadSettings(); await refresh(); U.toast('导入完成'); }
      catch (err) { U.toast('导入失败：' + err.message); }
      e.target.value = '';
    };
    $('clearAll').onclick = async () => {
      if (!confirm('确定清空所有账单与小票？此操作不可恢复，建议先导出备份。')) return;
      await DB.clearAll(); await refresh(); U.toast('已清空');
    };

    /* 启动登录校验与认证弹窗 */
    $('gateRegister').onclick = () => openAuth('register');
    $('gateLogin').onclick = () => openAuth('login');
    $('gateTrial').onclick = () => closeGate(true);
    $('gateCancel').onclick = () => closeGate(true);
    $('closeAuth').onclick = closeAuth;
    $('cancelAuth').onclick = closeAuth;
    $('authMask').onclick = e => { if (e.target === $('authMask')) closeAuth(); };
    $('btnOpenAuthLogin').onclick = () => openAuth('login');
    $('btnOpenAuthRegister').onclick = () => openAuth('register');
    document.querySelectorAll('[data-auth]').forEach(b => b.onclick = () => { setAuthMode(b.dataset.auth); $('authPass').value = ''; });

    /* 记一笔：分类选择 + 数字键盘 */
    $('catCancel').onclick = closeEntryFlow;
    $('calcCancel').onclick = () => showFlowView('catView');
    $('catGrid').onclick = e => {
      if (e.target.closest('[data-flowsetting]')) { closeEntryFlow(); openDrawer(); return; }
      const b = e.target.closest('[data-flowcat]'); if (!b) return;
      state.flowCategory = b.dataset.flowcat;
      renderCatGrid(); openCalc(b.dataset.flowcat);
    };
    document.querySelectorAll('[data-ctype]').forEach(b => b.onclick = () => {
      document.querySelectorAll('[data-ctype]').forEach(x => x.classList.toggle('active', x === b));
      state.flowType = b.dataset.ctype; state.flowCategory = ''; renderCatGrid();
    });
    $('keypad').onclick = e => { const b = e.target.closest('[data-key]'); if (b) pressKey(b.dataset.key); };
    $('calcDetail').onclick = openDetailFromFlow;
    $('calcDateInput').onchange = e => {
      state.calcDate = e.target.value || U.today();
      $('calcDateLabel').textContent = state.calcDate === U.today() ? '今天' : state.calcDate.slice(5);
    };
    $('authSubmit').onclick = submitAuth;
    $('authPass').onkeydown = e => { if (e.key === 'Enter') submitAuth(); };
    $('btnPush').onclick = openPushConfirm;
    $('btnPull').onclick = pullCloud;
    $('btnRefreshStatus').onclick = async () => { await renderMe(); U.toast('已刷新'); };
    $('btnLogout').onclick = async () => {
      if (!confirm('确定退出登录吗？本机数据不会被删除。')) return;
      try { await Cloud.logout(); } catch (_) { Cloud.clearSession(); }
      state.cloudStatus = null; await refresh(); U.toast('已退出登录');
      $('gateMask').classList.remove('hidden');
    };
    $('closePush').onclick = () => $('pushMask').classList.add('hidden');
    $('cancelPush').onclick = () => $('pushMask').classList.add('hidden');
    $('pushMask').onclick = e => { if (e.target === $('pushMask')) $('pushMask').classList.add('hidden'); };
    $('confirmPush').onclick = confirmPush;

    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); state.installPrompt = e; $('btnInstall').classList.remove('hidden'); });
    $('btnInstall').onclick = async () => { if (state.installPrompt) { state.installPrompt.prompt(); state.installPrompt = null; } };
  }

  async function saveOne(idx) {
    readOcrFields();
    const r = state.ocrResults[idx]; if (!r) return;
    const p = r.parsed;
    if (!p.amount || p.amount <= 0) { U.toast('金额无效'); return; }
    const rid = U.uid();
    await DB.addBill({ id: U.uid(), type: 'expense', amount: p.amount, category: p.category || '超市', account: state.accounts[0] || '现金', date: p.date || U.today(), note: p.merchant || '小票消费', image: r.preview, fromOcr: true, receiptId: rid, createdAt: Date.now() });
    await DB.addReceipt({ id: rid, image: r.preview, text: p.raw, parsed: p, createdAt: Date.now() });
    state.ocrResults.splice(idx, 1); renderOcrResults(); await refresh(); U.toast('已入账');
  }

  async function init() {
    try {
      await DB.init(); await loadSettings(); bind(); setAuthMode('login'); await refresh();
      $('entryDate').value = U.today();
      checkSession();
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
      if (window.matchMedia('(display-mode: standalone)').matches) $('installTip').textContent = '已以独立 App 模式运行。';
    } catch (e) {
      U.toast('初始化失败：' + e.message);
    }
  }
  document.addEventListener('DOMContentLoaded', init);
})();
