/* ============================================================================
 * rows_xstress.js —— 极限压力数据集 (完全虚构, 仅用于暴露图面缺陷)
 *
 * 与 rows_stress.js 的区别: rows_stress 按"现实装柜密度"标定(≤60 件/柜),
 * 本文件故意突破该上限, 用来回答一个问题 —— 件数远超可读上限时, 图面到底是
 * 「挤但正确」还是「重叠 / 错位 / 丢号」。
 *
 * 现实性校核: 40HQ 内空 12032×2352×2698 mm ≈ 76.4 m³, 载重 26 t。
 *   x200small 200 件 × 约 0.11 m³ ≈ 22 m³ / 约 13 t  —— 小型设备零件箱拼柜, 现实存在
 *   x150tiny  150 件 × 约 0.05 m³ ≈  7.5 m³ / 约  6 t —— 偏空, 但件数密度极高
 *   x120strip 120 件窄长条, 全部放不进件框, 件号只能外置 —— 引出线最易交叉
 *   x90cube    90 件 600 立方, 件框尺寸高度接近, 最易出现「看着一样」的错位
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.XSTRESS_ROWS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  let seed = 20261204;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));

  const NAMES = [
    '光谱模块', '采样探头', '温控单元', '电源模块', '驱动板卡', '散热组件',
    '密封件组', '紧固件包', '线束组件', '过滤芯', '标定件', '转接支架',
    '光学镜片', '位移传感器', '压力表', '继电器盒', '端子排', '编码器',
    '接线端子', '防护罩', '缓冲垫', '定位销', '检修工具', '备件包'
  ];
  const SPECS = ['S-01', 'T-02', 'P-03', 'M-04', 'K-05', 'R-06'];

  function row(name, spec, l, w, h, qty, gross, packType) {
    return { name, spec, packType: packType || '纸箱', mode: 'packed',
             l, w, h, qty, unitGross: gross, unitNet: Math.max(1, gross - 2), perBox: '' };
  }

  /* 1) 200 件小件 —— 件数远超 60 件上限 */
  const x200small = [];
  for (let i = 0; i < 200; i++) {
    x200small.push(row(NAMES[i % NAMES.length], SPECS[i % SPECS.length],
      ri(450, 700), ri(380, 550), ri(350, 500), 1, ri(45, 90)));
  }

  /* 2) 150 件更小件 —— 件框在图上只有几毫米 */
  const x150tiny = [];
  for (let i = 0; i < 150; i++) {
    x150tiny.push(row(NAMES[i % NAMES.length], SPECS[i % SPECS.length],
      ri(300, 520), ri(250, 400), ri(200, 350), 1, ri(20, 50)));
  }

  /* 3) 120 件窄长条 —— 件号必然全部外置 */
  const x120strip = [];
  for (let i = 0; i < 120; i++) {
    x120strip.push(row(pick(NAMES), pick(SPECS),
      ri(800, 1800), ri(120, 200), ri(120, 220), 1, ri(15, 45)));
  }

  /* 4) 90 件同规格立方 —— 最易「看着一样」而错位 */
  const x90cube = [];
  for (let i = 0; i < 90; i++) {
    x90cube.push(row(NAMES[i % NAMES.length], SPECS[i % SPECS.length],
      600, 600, ri(500, 700), 1, ri(60, 95), '木箱'));
  }

  return { x200small, x150tiny, x120strip, x90cube };
});
