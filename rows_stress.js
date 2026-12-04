/* ============================================================================
 * rows_stress.js —— 生图校验用的压力测试数据集 (完全虚构)
 *
 * 目的: 覆盖"箱体偏多"这一类真实场景, 检查图纸是否仍能标出每一件的件号。
 * 全部为合成设备/器材, 不含任何真实客户或项目信息。
 *
 * 【密度标定】——按现实装柜条件定标, 不拿人为构造的极限当训练目标:
 *   真实装柜的约束是"装完要么接近载重上限(40HQ 26 t), 要么接近体积上限"。
 *   演示数据(仪器设备拼柜)实测为 43~45 件/柜, 这是典型密度。
 *   散件再多, 现实中也很少超过 60 件/柜 —— 再密, 俯视图上的件号就糊成一片,
 *   那已经不是算法问题, 而是图面呈现能力的上限(见 draw.js 的 LABEL_READABLE_MAX)。
 *   故本数据集每个柜都控制在 ≤ 60 件, 且货物要真正把柜子装满, 不做"半空柜塞小件"。
 *
 * 场景(括号内为期望的单柜件数):
 *   denseMid   50 件中等箱 (1200~1600×700~900) —— 装满一柜的典型散件拼柜
 *   manyMixed  90 件混合 (大中小混杂 + 重件)    —— 典型多货主拼柜, 约 2 柜
 *   narrowStrip 40 件窄长件 (150~240 宽)        —— 放不进箱体内, 只能外置标注
 *   stacked    50 件可叠放木箱                   —— 检验叠放后的件号与层号
 *   tinyFill   60 件小件 (400~700)               —— 件数最多的可读情形(逼近上限)
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.STRESS_ROWS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 确定性伪随机 (固定种子 → 每次生成同样的数据, 便于回归对比)
  let seed = 20261130;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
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
             l, w, h, qty, unitGross: gross, unitNet: Math.max(1, gross - 3), perBox: '' };
  }

  /* --- 场景 1: 50 件中等箱 (装满一柜的典型散件拼柜) --- */
  const denseMid = [];
  for (let i = 0; i < 50; i++) {
    denseMid.push(row(NAMES[i % NAMES.length], SPECS[i % SPECS.length],
      ri(1200, 1600), ri(700, 900), ri(600, 900), 1, ri(260, 460)));
  }

  /* --- 场景 2: 90 件混合 (大中小混杂 + 重件) --- */
  const manyMixed = [];
  for (let i = 0; i < 90; i++) {
    const big = i % 9 === 0;
    if (big) {
      manyMixed.push(row(pick(NAMES), pick(SPECS), ri(1400, 2200), ri(800, 1500),
        ri(900, 1900), 1, ri(320, 620), '木箱'));
    } else {
      manyMixed.push(row(pick(NAMES), pick(SPECS), ri(700, 1300), ri(500, 900),
        ri(400, 1100), 1, ri(90, 260)));
    }
  }

  /* --- 场景 3: 60 件窄长件 (件号只能外置, 件数正好卡在可读上限) --- */
  const narrowStrip = [];
  for (let i = 0; i < 60; i++) {
    narrowStrip.push(row(pick(NAMES), pick(SPECS), ri(900, 2000), ri(150, 240),
      ri(150, 260), 1, ri(20, 60)));
  }

  /* --- 场景 4: 50 件可叠放木箱 --- */
  const stacked = [];
  for (let i = 0; i < 50; i++) {
    stacked.push(row(pick(NAMES), pick(SPECS), ri(700, 1200), ri(600, 950),
      ri(450, 750), 1, ri(60, 130), '木箱'));
  }

  /* --- 场景 5: 60 件小件 (件数最多的可读情形, 逼近上限) --- */
  const tinyFill = [];
  for (let i = 0; i < 60; i++) {
    tinyFill.push(row(NAMES[i % NAMES.length], SPECS[i % SPECS.length],
      ri(600, 1000), ri(500, 800), ri(450, 800), 1, ri(120, 280)));
  }

  return { denseMid, manyMixed, narrowStrip, stacked, tinyFill };
});
