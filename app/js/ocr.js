/* 小票 OCR 智能识别：浏览器端 Tesseract.js + 结构化解析，图片不出本机 */
const OCR = (() => {
  const TOTAL_WORDS = /(合计|总计|实付|应付|总额|总金额|收款|付款|应收|结算|台计|total|amount\s*due|grand\s*total)/i;
  const NOISE_WORDS = /(欢迎光临|谢谢惠顾|收银|会员|积分|小票|单号|流水号|操作员|机号|交易号|客服|电话|地址|支付宝|微信支付|付款码|订单号| Please)/i;
  const EXCLUDE_ITEM = /(合计|总计|小计|实付|应付|优惠|折扣|会员|积分|找回|找零|收款|付款|余额|共计|total|subtotal|discount|cash|change)/i;

  function lines(text) {
    return String(text || '').split(/\r?\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  }

  function normalizeNum(s) {
    let v = String(s).replace(/[,，]/g, m => m);
    if (/,\d{1,2}$/.test(v)) v = v.replace(/,(\d{1,2})$/, '.$1');
    v = v.replace(/[￥¥Y]/g, '');
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }

  function numbersIn(s) {
    const raw = String(s).match(/(?:[¥￥Y]\s*)?\d{1,8}(?:[.,]\d{1,2})?/g) || [];
    return raw.map(normalizeNum).filter(n => n !== null && n < 1000000);
  }

  function parseAmount(ls) {
    for (let i = ls.length - 1; i >= 0; i--) {
      if (TOTAL_WORDS.test(ls[i])) {
        const inLine = numbersIn(ls[i]);
        if (inLine.length) return Math.max(...inLine);
        for (let j = i + 1; j < Math.min(i + 3, ls.length); j++) {
          const n = numbersIn(ls[j]);
          if (n.length) return Math.max(...n);
        }
      }
    }
    const all = ls.flatMap(numbersIn).filter(n => n > 0);
    return all.length ? Math.max(...all) : null;
  }

  function parseDate(ls) {
    const text = ls.join(' ');
    let m = text.match(/(20\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
    if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    m = text.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = text.match(/(?:^|\s)(\d{1,2})[-/.](\d{1,2})(?:\s|$)/);
    if (m) {
      const y = new Date().getFullYear();
      return `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
    }
    return U.today();
  }

  function parseMerchant(ls) {
    const cand = [];
    for (const raw of ls.slice(0, 10)) {
      const s = raw.replace(NOISE_WORDS, '').replace(/[\s:：·\-—]+$/g, '').trim();
      if (/\d{5,}/.test(s) || /\d{1,2}:\d{2}/.test(s)) continue;
      if (/(19|20)\d{2}/.test(s) || /\d{1,6}[.,]\d{2}/.test(s)) continue;
      if (TOTAL_WORDS.test(s) || s.length < 2 || s.length > 30) continue;
      if (!/[\u4e00-\u9fa5A-Za-z]/.test(s)) continue;
      cand.push(s);
    }
    if (!cand.length) return '';
    return cand[0].slice(0, 24);
  }

  function parseItems(ls) {
    const items = [];
    for (const line of ls) {
      if (NOISE_WORDS.test(line) || TOTAL_WORDS.test(line) || EXCLUDE_ITEM.test(line)) continue;
      const nums = numbersIn(line);
      if (!nums.length) continue;
      const last = nums[nums.length - 1];
      if (last <= 0 || last > 100000) continue;
      let name = line.replace(/(?:[¥￥Y]\s*)?\d{1,8}(?:[.,]\d{1,2})?/g, '').replace(/[x×*]\s*\d+/gi, '').replace(/[\d\s.·-]+$/g, '').trim();
      name = name.replace(/^[¥￥]\s*/, '').slice(0, 24);
      if (name.length < 1 || !/[\u4e00-\u9fa5A-Za-z]/.test(name)) continue;
      if (/^\d+$/.test(name)) continue;
      items.push({ name, amount: last });
    }
    return items.slice(0, 30);
  }

  function parseReceiptText(text) {
    const ls = lines(text);
    const merchant = parseMerchant(ls);
    const amount = parseAmount(ls);
    const date = parseDate(ls);
    const items = parseItems(ls);
    const category = U.suggestCategory(`${merchant} ${items.map(i => i.name).join(' ')} ${text.slice(0, 300)}`) || '超市';
    return { merchant, amount, date, items, category, raw: String(text || '').slice(0, 4000), confidence: [merchant, amount, items.length].filter(Boolean).length / 3 };
  }

  async function preprocess(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im); im.onerror = reject; im.src = url;
      });
      const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, w, h);
      const preview = canvas.toDataURL('image/jpeg', 0.72);
      const data = ctx.getImageData(0, 0, w, h);
      const d = data.data;
      for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const v = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(data, 0, 0);
      return { processed: canvas.toDataURL('image/png'), preview };
    } finally { URL.revokeObjectURL(url); }
  }

  async function recognizeFiles(files, onProgress) {
    if (!window.Tesseract || !window.Tesseract.createWorker) {
      throw new Error('OCR 引擎未加载，请检查网络后刷新页面重试');
    }
    const report = (status, progress) => { if (onProgress) onProgress(status, progress); };
    let worker = null;
    const out = [];
    try {
      report('正在加载中文识别包…', 0.02);
      const options = {
        logger: m => {
          const p = typeof m.progress === 'number' ? m.progress : 0;
          const label = m.status === 'recognizing text' ? '正在识别文字…' :
            m.status === 'loading language traineddata' ? '正在加载识别包…' :
            m.status === 'initializing tesseract' ? '正在初始化引擎…' : '正在准备…';
          report(label, Math.min(0.98, 0.05 + p * 0.9));
        }
      };
      // 原生 Android 版：引擎、核心与语言包全部随 APK 内置，识别完全离线
      if (window.LEDGER_OFFLINE_OCR) {
        options.workerPath = '/tesseract/worker.min.js';
        options.corePath = '/tesseract';
        options.langPath = '/tesseract/lang';
        options.workerBlobURL = false;
      }
      worker = await Tesseract.createWorker(['chi_sim', 'eng'], 1, options);
      const arr = Array.from(files);
      for (let i = 0; i < arr.length; i++) {
        report(`正在处理第 ${i + 1}/${arr.length} 张…`, 0.05 + i / arr.length * 0.9);
        const { processed, preview } = await preprocess(arr[i]);
        const { data } = await worker.recognize(processed);
        out.push({ fileName: arr[i].name || '', preview, parsed: parseReceiptText(data.text) });
      }
      report('识别完成', 1);
      return out;
    } finally {
      if (worker) { try { await worker.terminate(); } catch (e) { /* ignore */ } }
    }
  }

  return { parseReceiptText, recognizeFiles, preprocess, lines, numbersIn };
})();
