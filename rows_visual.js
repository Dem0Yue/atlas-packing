/* ============================================================================
 * rows_visual.js —— 出图质量专项数据集 (完全虚构)
 *
 * 目的: 前面几套数据压的是"装箱算得对不对"(密度/件数/均衡),
 * 这一套专门压**标注是否清晰** —— 即图纸在极端工况下还能不能读:
 *   vTiny    极小件: 60×60 mm 的件在 1:45 下只有 1.33 mm 见方,
 *            而圈号直径 3.5~6.6 mm —— 物理上放不下, 必须外置引出。
 *            这是"标注清晰"最容易崩的场景。
 *   vSeq3    150 种规格: 序号到三位数, 圈号直径涨到 6.6 mm,
 *            单柜装不下一张 A3, 强制拆成分区放大图。
 *   vLongTxt 品名/规格/项目名超长(30~46 字): 压字、溢出、截断的考验。
 *   vMixed   混合包装 + 同品名异规格 + 同规格异重量: 考"按规格种类编号"的归并边界,
 *            以及散货/叠放/木箱在同一张图里的表现。
 *   vStack   叠放工况: z>0 的多层堆码, 虚线框与件号的关系。
 *   vFlat    平板车 17.5 m 极限: 超宽件 + 超长件 + 满载。
 *
 * 全部为合成数据, 不含任何真实客户或项目信息。
 * ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VISUAL_ROWS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let seed = 20261204;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

  function row(name, spec, l, w, h, qty, gross, packType, mode) {
    const m = mode || 'packed';
    const o = { name, spec, packType: packType || '纸箱', mode: m,
                l, w, h, qty, unitGross: gross, unitNet: Math.max(1, gross - 2), perBox: '' };
    if (m === 'loose') { o.perBox = 20; o.unitGross = Math.max(1, Math.round(gross / 20)); o.unitNet = Math.max(1, o.unitGross - 1); }
    return o;
  }

  /* ---------- 1) 极小件: 物理上放不下圈号 ---------- */
  const vTiny = [];
  for (let i = 0; i < 48; i++) {
    const s = ri(40, 90);
    vTiny.push(row('微型驱动单元 ' + (i + 1), 'MT-' + String(i + 1).padStart(3, '0'),
      s, s, ri(30, 80), ri(2, 6), ri(1, 4), '纸箱'));
  }
  for (let i = 0; i < 24; i++) {
    const s = ri(120, 260);
    vTiny.push(row('紧凑模块 ' + (i + 1), 'CM-' + String(i + 1).padStart(3, '0'),
      s, s, ri(60, 140), ri(1, 3), ri(3, 12), '纸箱'));
  }

  /* ---------- 2) 150 种规格: 三位数序号 + 强制拆图 ---------- */
  const vSeq3 = [];
  for (let i = 0; i < 150; i++) {
    const l = ri(600, 1500), w = ri(400, 900), h = ri(300, 1200);
    vSeq3.push(row('规格件 ' + (i + 1), 'SP-' + String(i + 1).padStart(3, '0'),
      l, w, h, 1, ri(20, 220), i % 7 === 0 ? '木箱' : '纸箱'));
  }

  /* ---------- 3) 超长文字 ---------- */
  const LONG_NAMES = [
    '高精度连续扫描光电测量单元总成',
    '带自润滑轴承的深沟球轴承组及配套密封件',
    '超薄壁不锈钢波纹管补偿器(带法兰与限位拉杆)',
    '智能型多回路电子式互感器及配套二次接线盒',
    '高耐压复合绝缘子组件(户外型/带均压环)'
  ];
  const LONG_SPECS = [
    'HG-2024-0721-A/B型-左旋-国标III级-配M12配套螺栓',
    'DN300 PN40 双向旋转密封-法兰RF-316L-带吹扫接口',
    'TYPE-IV-B 认证级 防爆外壳 IP66 带电缆格兰头与观察窗'
  ];
  const vLongTxt = [];
  for (let i = 0; i < 26; i++) {
    vLongTxt.push(row(LONG_NAMES[i % LONG_NAMES.length],
      LONG_SPECS[i % LONG_SPECS.length],
      ri(700, 1400), ri(500, 900), ri(400, 1100), ri(1, 4), ri(40, 260),
      i % 5 === 0 ? '木箱' : '纸箱'));
  }
  for (let i = 0; i < 10; i++) {
    vLongTxt.push(row('超长品名测试件 ' + (i + 1) + '——附加说明文字用于检验截断与压框',
      'SPEC-' + 'X'.repeat(28),
      ri(400, 800), ri(300, 600), ri(300, 700), 1, ri(10, 60), '纸箱'));
  }

  /* ---------- 4) 混合包装 + 归并边界 ---------- */
  const vMixed = [];
  // 同品名、同规格、同毛重 → 应合并为一种
  for (let i = 0; i < 8; i++) vMixed.push(row('标准泵体', 'PU-100', 1200, 600, 800, 3, 260, '纸箱'));
  // 同品名、同规格、不同毛重 → 应是两种
  vMixed.push(row('标准泵体', 'PU-100', 1200, 600, 800, 2, 340, '纸箱'));
  // 同品名、不同规格 → 两种
  vMixed.push(row('标准泵体', 'PU-200', 1400, 700, 900, 2, 300, '纸箱'));
  // 同规格、不同品名 → 两种
  vMixed.push(row('备品泵体', 'PU-100', 1200, 600, 800, 2, 260, '纸箱'));
  // 木箱 / 铁架 / 散货
  for (let i = 0; i < 6; i++) vMixed.push(row('精密齿轮箱 ' + (i + 1), 'GB-' + (i + 1), 900, 700, 700, ri(1, 3), ri(300, 700), '木箱'));
  for (let i = 0; i < 4; i++) vMixed.push(row('钢制框架件 ' + (i + 1), 'FR-' + (i + 1), 1500, 1100, 1600, ri(1, 2), ri(400, 900), '铁架'));
  for (let i = 0; i < 4; i++) vMixed.push(row('散装紧固件 ' + (i + 1), 'SC-' + (i + 1), 400, 300, 200, ri(30, 60), ri(200, 500), '纸箱', 'loose'));

  /* ---------- 5) 叠放工况 ---------- */
  const vStack = [];
  for (let i = 0; i < 40; i++) {
    vStack.push(row('可叠放箱 ' + (i + 1), 'ST-' + (i + 1),
      ri(700, 1100), ri(500, 800), ri(350, 500), ri(1, 2), ri(60, 200), '木箱'));
  }

  /* ---------- 6) 平板车 17.5 m 极限 ---------- */
  const vFlat = [];
  for (let i = 0; i < 18; i++) {
    vFlat.push(row('超宽构件 ' + (i + 1), 'WB-' + (i + 1),
      ri(3000, 9000), ri(1800, 2400), ri(700, 1600), 1, ri(500, 2600), '钢卷'));
  }
  for (let i = 0; i < 14; i++) {
    vFlat.push(row('超长型材 ' + (i + 1), 'LN-' + (i + 1),
      ri(11000, 17000), ri(200, 500), ri(200, 600), ri(1, 3), ri(200, 900), '纸箱'));
  }

  return { vTiny, vSeq3, vLongTxt, vMixed, vStack, vFlat };
});
