/* 分类线性图标：统一 24x24 viewBox，currentColor 描边 */
const Icons = (() => {
  const P = {
    '餐饮': '<path d="M6 3v7a2 2 0 0 0 4 0V3M8 10v11M18 3c-2 2-3 5-3 8h3v10"/>',
    '购物': '<path d="M5 8h14l-1.2 12H6.2zM9 9V6a3 3 0 0 1 6 0v3"/>',
    '日用': '<path d="M10 3h4v3l2 2v12H8V8l2-2zM8 12h8"/>',
    '交通': '<rect x="4" y="4" width="16" height="13" rx="2"/><path d="M4 11h16M7 17v3M17 17v3M8 14h.01M16 14h.01"/>',
    '蔬菜': '<path d="M12 9c-3 0-5 3-5 6 0 3 2 6 5 6s5-3 5-6c0-3-2-6-5-6z"/><path d="M12 9c0-3 1-5 4-6 0 3-1 5-4 6zM12 9c-1-2-3-3-5-3 1 2 2 3 5 3z"/>',
    '水果': '<path d="M12 8c-2-2-7-1-7 4 0 4 3 8 5.5 8 1 0 1.2-.5 1.5-.5s.5.5 1.5.5C16 20 19 16 19 12c0-5-5-6-7-4zM12 8c0-3 1-5 3-5"/>',
    '零食': '<path d="M6 11h12l-1.5 9h-9zM12 11V7M8 7c0-2 2-4 4-4s4 2 4 4H8zM9 15h.01M15 15h.01"/>',
    '运动': '<circle cx="5.5" cy="17" r="3.2"/><circle cx="18.5" cy="17" r="3.2"/><path d="M5.5 17l4-8h5l4 8M9.5 9h4M14 9l-2.5 8"/>',
    '娱乐': '<path d="M9 11a3 3 0 1 1 5 2.2V17a2 2 0 1 1-4 0v-2.5"/><circle cx="17" cy="8" r="3"/><path d="M12 20h3"/>',
    '通讯': '<path d="M7 4c-2 0-3 1.5-3 3.5 0 6 6.5 12.5 12.5 12.5 2 0 3.5-1 3.5-3l-3.5-2-2 2c-2.5-1.2-5-3.7-6.2-6.2l2-2z"/><path d="M15 4a5 5 0 0 1 5 5"/>',
    '服饰': '<path d="M8 4l-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3-2 2h-4z"/>',
    '美容': '<path d="M12 3v8M9 11h6v9H9zM8 20h8"/><path d="M12 3c2 0 3 1.5 3 3M12 3c-2 0-3 1.5-3 3"/>',
    '社交': '<path d="M4 6a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v4a3 3 0 0 1-3 3H9l-4 3v-3a3 3 0 0 1-1-2z"/><circle cx="17" cy="17" r="4"/><path d="M17 15v4M15 17h4"/>',
    '旅行': '<path d="M21 3L3 10l7 3 3 8zM10 13l4-4"/>',
    '烟酒': '<path d="M8 4h8l-1 6a3 3 0 0 1-6 0zM12 13v6M8 20h8"/><path d="M17 4h3M18.5 4c0 2-1 3-1 3"/>',
    '数码': '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2M10 6h4"/>',
    '汽车': '<path d="M4 15l2-6h12l2 6v3H4zM6 9l1-2h10l1 2M4 15h16"/><circle cx="7.5" cy="18" r="1.3"/><circle cx="16.5" cy="18" r="1.3"/>',
    '医疗': '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M12 11v5M9.5 13.5h5"/>',
    '书籍': '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2zM9 4v10l2-1.5 2 1.5"/>',
    '学习': '<path d="M2 9l10-5 10 5-10 5zM6 11v5c0 2 3 3 6 3s6-1 6-3v-5M21 9v6"/>',
    '宠物': '<path d="M5 10l1-6 4 3h4l4-3 1 6a7 7 0 0 1-7 8 7 7 0 0 1-7-8z"/><path d="M9 13h.01M15 13h.01M11 16h2"/>',
    '礼金': '<rect x="3" y="6" width="18" height="14" rx="2"/><path d="M3 8l9 7 9-7M9 3h6M12 3v4"/>',
    '礼物': '<rect x="4" y="9" width="16" height="11" rx="1"/><path d="M2 9h20M12 9v11M12 9c-4 0-6-1-6-3a2 2 0 1 1 4-1c.7 1.5 2 4 2 4zM12 9c4 0 6-1 6-3a2 2 0 1 0-4-1c-.7 1.5-2 4-2 4z"/>',
    '办公': '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5h6v2M3 13h18M11 13v2h2v-2"/>',
    '维修': '<path d="M14 4l6 6-3 3-6-6zM11 7l-8 8 2 2 8-8M4 19l3 3"/>',
    '捐赠': '<path d="M12 20s-7-4.5-7-9a4 4 0 0 1 7-2 4 4 0 0 1 7 2c0 4.5-7 9-7 9z"/><path d="M3 10h4M17 10h4"/>',
    '彩票': '<path d="M3 7h18v4a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z"/><path d="M9 10v6M9 10h2a2 2 0 0 1 0 4H9M16 10c-1 0-2 1-2 3s1 3 2 3 2-1 2-3-1-3-2-3z"/>',
    '亲友': '<path d="M3 11l9-7 9 7v9H3z"/><circle cx="12" cy="12" r="2"/><path d="M8 20c0-2 2-4 4-4s4 2 4 4"/>',
    '快递': '<path d="M12 3l9 4.5v9L12 21l-9-4.5v-9zM3 7.5l9 4.5 9-4.5M12 12v9M7.5 5.2l9 4.5"/>',
    '超市': '<path d="M3 4h2l2 11h11l2-8H6M9 20h.01M17 20h.01"/><circle cx="9" cy="19" r="1.2"/><circle cx="17" cy="19" r="1.2"/>',
    '居住': '<path d="M3 11l9-8 9 8v10H3zM9 21v-7h6v7"/>',
    '人情': '<path d="M4 8h16v12H4zM4 8l8 6 8-6M12 14v6M9 3h6M12 3v3"/>',
    '其他': '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16h.01"/>',
    '设置': '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.3 1a7 7 0 0 0-1.7-1L14.6 3H9.4l-.3 2.6a7 7 0 0 0-1.7 1l-2.3-1-2 3.4L5 11a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 1.7 1l.3 2.6h5.2l.3-2.6a7 7 0 0 0 1.7-1l2.3 1 2-3.4-2-1.5a7 7 0 0 0 .1-1z"/>',
    '工资': '<circle cx="12" cy="12" r="9"/><path d="M8 8l4 4 4-4M12 12v5M9.5 13.5h5"/>',
    '副业': '<path d="M13 3L5 13h6l-1 8 9-11h-6z"/>',
    '理财': '<path d="M3 18l6-6 4 3 8-9M16 6h5v5"/>',
    '红包': '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M4 8c3 0 5 2 8 4 3-2 5-4 8-4M12 12v4M10 14h4"/>',
    '其他收入': '<circle cx="12" cy="12" r="9"/><path d="M8 12h8M12 8v8"/>',
    '报销': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h5M8 17h3"/>',
    '兼职': '<circle cx="12" cy="8" r="3"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6M17 4l4 4-4 4"/>'
  };
  function svg(name, size) {
    const d = P[name];
    if (!d) return null;
    return `<svg viewBox="0 0 24 24" width="${size || 26}" height="${size || 26}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  }
  return { svg, has: name => !!P[name] };
})();
