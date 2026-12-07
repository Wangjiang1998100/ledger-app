/* 本机数据服务客户端：注册 / 登录 / 会话 / 账目推送与拉取 */
const Cloud = (() => {
  const TOKEN_KEY = 'ledger-cloud-token';
  const USER_KEY = 'ledger-cloud-user';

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

  async function api(path, { method = 'GET', body, auth = true } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (auth && token()) headers['Authorization'] = 'Bearer ' + token();
    let res;
    try {
      res = await fetch('/api' + path, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (_) {
      throw new Error('无法连接本机数据服务，请使用本机地址打开 App（http://127.0.0.1:8765）');
    }
    let data;
    try { data = await res.json(); }
    catch (_) { throw new Error('数据服务返回异常（HTTP ' + res.status + '）'); }
    if (!res.ok || data.ok === false) {
      if (res.status === 401) clearSession();
      throw new Error(data.error || '请求失败（HTTP ' + res.status + '）');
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
  async function status() { return await api('/sync/status'); }
  async function push(payload, replace) { return await api('/sync/push', { method: 'POST', body: { ...payload, replace: !!replace } }); }
  async function pull() { return await api('/sync/pull'); }

  return { token, user, register, login, logout, me, status, push, pull, clearSession };
})();
