/* 通用工具与默认字典 */
const U = (() => {
  const CATEGORIES = [
    { name: '餐饮', icon: '食', color: '#2688FF', type: 'expense' },
    { name: '购物', icon: '购', color: '#4A9CFF', type: 'expense' },
    { name: '日用', icon: '用', color: '#4A9CFF', type: 'expense' },
    { name: '交通', icon: '行', color: '#5A7FD0', type: 'expense' },
    { name: '蔬菜', icon: '菜', color: '#1668D6', type: 'expense' },
    { name: '水果', icon: '果', color: '#1E79E8', type: 'expense' },
    { name: '零食', icon: '零', color: '#74B6FF', type: 'expense' },
    { name: '运动', icon: '动', color: '#74B6FF', type: 'expense' },
    { name: '娱乐', icon: '乐', color: '#74B6FF', type: 'expense' },
    { name: '通讯', icon: '讯', color: '#3E8FD9', type: 'expense' },
    { name: '服饰', icon: '衣', color: '#6E9DE0', type: 'expense' },
    { name: '美容', icon: '美', color: '#6E9DE0', type: 'expense' },
    { name: '社交', icon: '交', color: '#5A7FD0', type: 'expense' },
    { name: '旅行', icon: '旅', color: '#3E8FD9', type: 'expense' },
    { name: '烟酒', icon: '酒', color: '#356FBE', type: 'expense' },
    { name: '数码', icon: '数', color: '#4A9CFF', type: 'expense' },
    { name: '汽车', icon: '车', color: '#5A7FD0', type: 'expense' },
    { name: '医疗', icon: '医', color: '#3E8FD9', type: 'expense' },
    { name: '书籍', icon: '书', color: '#356FBE', type: 'expense' },
    { name: '学习', icon: '学', color: '#4A9CFF', type: 'expense' },
    { name: '宠物', icon: '宠', color: '#2688FF', type: 'expense' },
    { name: '礼金', icon: '礼', color: '#2C6CB8', type: 'expense' },
    { name: '礼物', icon: '物', color: '#6E9DE0', type: 'expense' },
    { name: '办公', icon: '公', color: '#356FBE', type: 'expense' },
    { name: '维修', icon: '修', color: '#9CC9FF', type: 'expense' },
    { name: '捐赠', icon: '捐', color: '#1E79E8', type: 'expense' },
    { name: '彩票', icon: '票', color: '#74B6FF', type: 'expense' },
    { name: '亲友', icon: '亲', color: '#356FBE', type: 'expense' },
    { name: '快递', icon: '递', color: '#4A9CFF', type: 'expense' },
    { name: '超市', icon: '超', color: '#2688FF', type: 'expense' },
    { name: '居住', icon: '住', color: '#356FBE', type: 'expense' },
    { name: '人情', icon: '情', color: '#2C6CB8', type: 'expense' },
    { name: '其他', icon: '·', color: '#9CC9FF', type: 'expense' },
    { name: '工资', icon: '薪', color: '#1668D6', type: 'income' },
    { name: '副业', icon: '副', color: '#2688FF', type: 'income' },
    { name: '理财', icon: '益', color: '#1668D6', type: 'income' },
    { name: '红包', icon: '红', color: '#6E9DE0', type: 'income' },
    { name: '报销', icon: '报', color: '#3E8FD9', type: 'income' },
    { name: '兼职', icon: '兼', color: '#2688FF', type: 'income' },
    { name: '其他收入', icon: '·', color: '#9CC9FF', type: 'income' }
  ];
  const KEYWORDS = {
    '餐饮': ['餐', '饭', '食', '奶茶', '咖啡', '面', '粉', '火锅', '烧烤', '外卖', '肯德基', '麦当劳', '星巴克', '汉堡', '小吃', '茶', '酒楼', ' food', 'restaurant', 'cafe', 'coffee', 'starbucks', 'latte', 'cookie', 'mcdonald', 'kfc'],
    '超市': ['超市', '便利', '便利店', '永辉', '沃尔玛', '家乐福', '华润万家', '物美', '大润发', '盒马', '7-11', '全家', '罗森', 'store', 'market', 'walmart', 'carrefour'],
    '交通': ['加油', '地铁', '公交', '出租', '停车', '高铁', '火车', '机票', '打车', '滴滴', '交通', 'metro', 'taxi', 'gas'],
    '日用': ['日用', '清洁', '洗护', '纸巾', '牙膏', '洗衣', '家居', '五金', '文具', '书店', '图书'],
    '服饰': ['服饰', '服装', '鞋', '衣', '优衣库', '商场', '专卖'],
    '娱乐': ['电影', '影院', '游戏', 'ktv', '健身', '旅游', '门票', '视频', '音乐'],
    '医疗': ['药', '医院', '诊所', '体检', '口腔', '眼镜', '医疗'],
    '居住': ['房租', '物业', '水电', '燃气', '宽带', '家具', '家装'],
    '人情': ['礼', '红包', '随礼', '结婚', '生日'],
    '工资': ['工资', '薪资', '发薪', 'salary'],
    '理财': ['利息', '分红', '基金', '收益', '股息'],
    '副业': ['稿费', '兼职', '佣金', '劳务'],
    '红包': ['红包', '转账收款'],
    '购物': ['商场', '专卖店', '网购', '淘宝', '京东', '旗舰店'],
    '蔬菜': ['蔬菜', '青菜', '生鲜', '菜市场'],
    '水果': ['水果', '果业', '鲜果'],
    '零食': ['零食', '面包', '蛋糕', '甜品', '烘焙'],
    '运动': ['健身', '运动', '体育馆', '瑜伽'],
    '通讯': ['话费', '流量', '宽带费', '手机费'],
    '旅行': ['酒店', '民宿', '旅行', '航班', '景区'],
    '数码': ['数码', '电子', '手机', '电脑', '配件'],
    '汽车': ['洗车', '保养', '车险', '加油'],
    '书籍': ['书店', '图书', '书城'],
    '学习': ['学费', '培训', '课程', '网课'],
    '宠物': ['宠物', '猫粮', '狗粮', '兽医'],
    '办公': ['办公', '打印', '文具'],
    '快递': ['快递', '顺丰', '运费', '邮费'],
    '报销': ['报销', '退款'],
    '兼职': ['兼职', '外快']
  };
  const ACCOUNTS = ['现金', '微信', '支付宝', '银行卡', '信用卡', '其他'];

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function money(n) { return (Number(n) || 0).toFixed(2); }
  function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function monthKey(dateStr) { return (dateStr || today()).slice(0, 7); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function cat(name, type) { return CATEGORIES.find(c => c.name === name && (!type || c.type === type)) || CATEGORIES.find(c => c.name === '其他'); }
  function suggestCategory(text) {
    const t = String(text || '').toLowerCase();
    for (const [name, words] of Object.entries(KEYWORDS)) {
      if (words.some(w => t.includes(w.toLowerCase()))) return name;
    }
    return null;
  }
  let toastTimer;
  function toast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function monthLabel(key) { const [y, m] = key.split('-'); return `${y} 年 ${Number(m)} 月`; }
  function shiftMonth(key, delta) {
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return { CATEGORIES, KEYWORDS, ACCOUNTS, uid, money, today, monthKey, esc, cat, suggestCategory, toast, monthLabel, shiftMonth };
})();
