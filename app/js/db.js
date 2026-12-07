/* IndexedDB 本地数据层：所有账单与小票仅存本机 */
const DB = (() => {
  const NAME = 'ledger-local-v1';
  const VERSION = 1;
  let db = null;

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('bills')) {
          const s = d.createObjectStore('bills', { keyPath: 'id' });
          s.createIndex('date', 'date');
          s.createIndex('type', 'type');
          s.createIndex('category', 'category');
        }
        if (!d.objectStoreNames.contains('receipts')) d.createObjectStore('receipts', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('recurring')) d.createObjectStore('recurring', { keyPath: 'id' });
      };
      req.onsuccess = () => { db = req.result; resolve(db); };
      req.onerror = () => reject(req.error);
    });
  }

  function tx(store, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      const req = fn(s);
      t.oncomplete = () => resolve(req ? req.result : null);
      t.onerror = () => reject(t.error);
    });
  }

  async function init() {
    if (db) return;
    await open();
    const cats = await getSetting('categories', null);
    if (!cats) await setSetting('categories', U.CATEGORIES);
    const acc = await getSetting('accounts', null);
    if (!acc) await setSetting('accounts', U.ACCOUNTS);
    if ((await getSetting('budgetTotal', null)) === null) await setSetting('budgetTotal', 0);
    if ((await getSetting('categoryBudgets', null)) === null) await setSetting('categoryBudgets', {});
  }

  const getAllBills = () => tx('bills', 'readonly', s => s.getAll());
  const addBill = b => tx('bills', 'readwrite', s => s.put(b));
  const deleteBill = id => tx('bills', 'readwrite', s => s.delete(id));
  const getBillsByMonth = async m => (await getAllBills()).filter(b => (b.date || '').startsWith(m));

  function getSetting(key, fallback) {
    return tx('settings', 'readonly', s => s.get(key)).then(r => r ? r.value : fallback);
  }
  function setSetting(key, value) { return tx('settings', 'readwrite', s => s.put({ key, value })); }

  const addReceipt = r => tx('receipts', 'readwrite', s => s.put(r));
  const getReceipt = id => tx('receipts', 'readonly', s => s.get(id));
  const getAllReceipts = () => tx('receipts', 'readonly', s => s.getAll());
  const getRecurring = () => tx('recurring', 'readonly', s => s.getAll());
  const addRecurring = r => tx('recurring', 'readwrite', s => s.put(r));
  const deleteRecurring = id => tx('recurring', 'readwrite', s => s.delete(id));

  async function exportAll() {
    return {
      app: 'ledger-v0.1', exportedAt: new Date().toISOString(),
      bills: await getAllBills(),
      receipts: await getAllReceipts(),
      recurring: await getRecurring(),
      settings: {
        categories: await getSetting('categories', U.CATEGORIES),
        accounts: await getSetting('accounts', U.ACCOUNTS),
        budgetTotal: await getSetting('budgetTotal', 0),
        categoryBudgets: await getSetting('categoryBudgets', {})
      }
    };
  }

  async function importAll(obj) {
    if (!obj || !Array.isArray(obj.bills)) throw new Error('文件格式不正确');
    const t = db.transaction(['bills', 'receipts', 'recurring', 'settings'], 'readwrite');
    ['bills', 'receipts', 'recurring'].forEach(store => {
      const s = t.objectStore(store);
      if (Array.isArray(obj[store])) obj[store].forEach(r => s.put(r));
    });
    const ss = t.objectStore('settings');
    Object.entries(obj.settings || {}).forEach(([key, value]) => ss.put({ key, value }));
    return new Promise((resolve, reject) => {
      t.oncomplete = resolve;
      t.onerror = () => reject(t.error);
    });
  }

  function clearAll() {
    const t = db.transaction(['bills', 'receipts', 'recurring'], 'readwrite');
    ['bills', 'receipts', 'recurring'].forEach(s => t.objectStore(s).clear());
    return new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); });
  }

  return { init, getAllBills, addBill, deleteBill, getBillsByMonth, getSetting, setSetting, addReceipt, getReceipt, getAllReceipts, getRecurring, addRecurring, deleteRecurring, exportAll, importAll, clearAll };
})();
