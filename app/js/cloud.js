/* 云端数据服务客户端：注册 / 登录 / 会话 / 账目推送与拉取
 * 浏览器版走同源 fetch；原生 Android 版走 LedgerBridge 的原生 HTTP 通道。 */
const Cloud = (() => {
  const TOKEN_KEY = 'ledger-cloud-token';
  const USER_KEY = 'ledger-cloud-user';
  const BASE_KEY = 'ledger-api-base';

  function token() { return localStorage.getItem(TOKEN_KEY) || ''; }
  function user() {
    try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); }
    catch (_) { return null; }
  }
  function setSession(tokenValue, info) {
    localStorage.setItem(TOKEN_KEY, tokenValue);
    localStorage.setItem(USER_KEY, JSON.stringify(info));
  }
  function clearSession() {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }
  function base() {
    return (localStorage.getItem(BASE_KEY) || window.LEDGER_API_BASE || '/api').replace(/\/+$/, '');
  }
  function setBase(value) {
    const v = String(value || '').trim().replace(/\/+$/, '');
    if (v) localStorage.setItem(BASE_KEY, v); else localStorage.removeItem(BASE_KEY);
  }

  /* ---------- 原生通道 ---------- */
  let seq = 0;
  const pending = {};
  window.__ledgerNativeCb = (id, result) => {
    const p = pending[id];
    if (!p) return;
    delete pending[id];
    try { p.resolve(typeof result === 'string' ? JSON.parse(result) : result); }
    catch (_) { p.resolve({ status: 0, body: '{}' }); }
  };
  function nativeRequest(url, method, headers, bodyText) {
    return new Promise(resolve => {
      const id = 'r' + (++seq) + '_' + Date.now();
      pending[id] = { resolve };
      try {
        window.LedgerBridge.request(id, method, url, bodyText || '', headers.Authorization || '');
      } catch (_) { delete pending[id]; resolve({ status: 0, body: '{}' }); }
      setTimeout(() => {
        if (pending[id]) { delete pending[id]; resolve({ status: 0, body: '{}' }); }
      }, 95000);
    });
  }

  async function api(path, { method = 'GET', body, auth = true } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth && token()) headers['Authorization'] = 'Bearer ' + token();
    const bodyText = body === undefined ? undefined : JSON.stringify(body);
    let status, raw;
    if (window.LedgerBridge && window.LedgerBridge.request) {
      const r = await nativeRequest(base() + path, method, headers, bodyText);
      status = r.status; raw = r.body;
    } else {
      let res;
      try {
        res = await fetch(base() + path, { method, headers, body: bodyText });
      } catch (_) {
        throw new Error('无法连接数据服务，请检查网络或服务器地址');
      }
      status = res.status;
      try { raw = await res.text(); } catch (_) { raw = ''; }
    }
    let data;
    try { data = JSON.parse(raw || '{}'); }
    catch (_) { throw new Error('数据服务返回异常（HTTP ' + status + '）'); }
    if (status < 200 || status >= 300 || data.ok === false) {
      if (status === 401) clearSession();
      throw new Error(data.error || '请求失败（HTTP ' + status + '）');
    }
    return data;
  }

  async function register(username, password, nickname) {
    const data = await api('/register', { method: 'POST', body: { username, password, nickname }, auth: false });
    setSession(data.token, data.user);
    return data.user;
  }
  async function login(username, password) {
    const data = await api('/login', { method: 'POST', body: { username, password }, auth: false });
    setSession(data.token, data.user);
    return data.user;
  }
  async function logout() {
    try { await api('/logout', { method: 'POST', body: {} }); }
    finally { clearSession(); }
  }
  async function me() { return (await api('/me')).user; }
  async function health() { return await api('/health', { auth: false }); }
  async function status() { return await api('/sync/status'); }
  async function push(payload, replace) { return await api('/sync/push', { method: 'POST', body: { ...payload, replace: !!replace } }); }
  async function pull() { return await api('/sync/pull'); }

  return { token, user, base, setBase, register, login, logout, me, health, status, push, pull, clearSession };
})();
