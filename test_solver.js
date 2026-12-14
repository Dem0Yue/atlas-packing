/* 回归测试: 用演示数据 (通用设备合成清单) 验证求解器 */
const S = require('./solver.js');
const rows = require('./rows_demo.js');

const C = { L: 12032, W: 2352, H: 2698, payload: 26000 };
const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false,
  maxContainers: 0
};

const t0 = Date.now();
const res = S.solve(rows, C, cons, { timeBudgetMs: 6000 });
const dt = Date.now() - t0;

console.log(`求解耗时 ${dt} ms | 包装件 ${res.packages.length}`);
console.log(`可行柜数组合: ${res.solutions.map(s => `${s.n}柜/叠放${s.stacked}件`).join('  ')}`);
if (!res.best) { console.log('无解'); process.exit(1); }

const b = res.best;
console.log(`\n最优: ${b.containers.length} 柜, 叠放 ${b.stacked} 件`);
b.containers.forEach(c => {
  const m = S.metrics(c, cons);
  console.log(`\n[${c.tag}] ${c.placements.length} 件 | 占柜长 ${m.usedL} (尾留 ${m.tail}) | ` +
    `毛重 ${m.gross.toFixed(0)} kg | 体积 ${m.vol.toFixed(2)} m³ | 柜内最高 ${m.maxTop} | ` +
    `木箱堆高 ${m.woodMax} | 横向重心 ${m.cog.toFixed(0)} (中线 ${C.W / 2}, 偏 ${m.cogOffset.toFixed(0)}) | ` +
    `纵向重心 ${m.cogX.toFixed(0)} (偏 ${m.cogXOffset.toFixed(0)}) | 竖向重心 ${m.cogZ.toFixed(0)}`);
  c.placements.slice().sort((a, x) => a.x - x.x || a.y - x.y).forEach(p => {
    console.log(`   箱${String(p.pkg.uid + 1).padStart(2)} ${p.pkg.name.slice(0, 18).padEnd(20)}` +
      ` x=${String(p.x).padStart(6)} y=${String(p.y).padStart(5)} z=${String(p.z).padStart(4)}` +
      ` ${p.l}×${p.w}×${p.h} ${p.pkg.gross}kg${p.rot ? ' (旋转)' : ''}`);
  });
});

const fails = res.checks.filter(c => !c.ok);
console.log(`\n校验 ${res.checks.length} 项, 失败 ${fails.length} 项`);
fails.forEach(f => console.log(`  [FAIL] ${f.name} ${f.detail}`));

// 回归判定: 演示清单固定 → 总重固定 9558 kg; 3 个载具 (尾柜装余量)
//   2026-12-14 起由 9533 改为 9558: 散货箱毛重原先漏算每件的包装自重
//   (用单净重当毛重基数), 且尾箱沿用满箱外廓 —— 两处都已在 solver 修正。
const totalGross = b.containers.reduce((s, c) => s + S.metrics(c, cons).gross, 0);
let bad = 0;
function chk(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) bad++;
}
chk('总毛重 = 9558 kg', Math.round(totalGross) === 9558, '实得 ' + totalGross.toFixed(0));
chk('需要 3 个载具', b.containers.length === 3, '实得 ' + b.containers.length);
// 载具数下界与最优性: 必须如实暴露, 界面才能说"本次找到"而不是"已证最少"
chk('暴露载具数下界', res.lowerBound >= 1, '下界 ' + res.lowerBound);
chk('未达下界时不谎称已证最优',
    res.provedOptimal === (res.best.containers.length === res.lowerBound),
    'found ' + res.best.containers.length + ' lb ' + res.lowerBound + ' proved ' + res.provedOptimal);
chk('全部校验项通过', fails.length === 0, fails.map(f => f.name).join('; '));
chk('重心坐标在载具内', b.containers.every(c => {
  const m = S.metrics(c, cons);
  return m.cogX >= 0 && m.cogX <= C.L && m.cog >= 0 && m.cog <= C.W && m.cogZ >= 0 && m.cogZ <= C.H;
}));

// 货物块整体居中: 每柜的地面件外接矩形中心应落在柜宽中线上 (唯一横向定位规则)
const mids = b.containers.map(c => {
  const fl = c.placements.filter(p => p.z === 0);
  let minY = Infinity, maxY = -Infinity;
  for (const p of fl) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + p.w); }
  return (minY + maxY) / 2;
});
chk('货物块整体居中(块中心对准柜宽中线 ≤1mm)',
  mids.every(m => Math.abs(m - C.W / 2) <= 1),
  mids.map(m => (m - C.W / 2).toFixed(1)).join(' / ') + ' mm');

// 宽度用满: 块内密度 ≥ 85% (排成一条长龙时该值只有 ~50%)
const fills = b.containers.map(c => S.planFill(c));
chk('块内平面利用率 ≥ 85%(小件并排, 宽度用满)',
  fills.every(f => f >= 0.85), fills.map(f => (f * 100).toFixed(1) + '%').join(' / '));

// 纵向重心: 落在载具长度中部的容差带内 (±10% 载具长)
// —— 旧版示例曾偏到 -2760 mm (重件全挤在柜门端), 属偏载
const cogXs = b.containers.map(c => S.metrics(c, cons));
chk('纵向重心在容差带内 (±10% 载具长)',
  cogXs.every(m => m.cogXOk),
  cogXs.map(m => `偏 ${m.cogXOffset.toFixed(0)} / 容差 ±${m.cogBand.toFixed(0)} mm`).join(' | '));

// 纵向重心偏移不得超过载具长的 10% (硬上限, 防止"偏一点也放过")
chk('纵向重心偏移 ≤ 载具长 10%',
  cogXs.every(m => Math.abs(m.cogXOffset) <= C.L * 0.10 + 1),
  cogXs.map(m => `${(Math.abs(m.cogXOffset) / C.L * 100).toFixed(1)}%`).join(' / '));

// 货物块不越界: 前后都留有间隙, 没有一件伸出载具
const gaps = b.containers.map(c => {
  const m = S.metrics(c, cons);
  return [m.headGap, m.tail];
});
chk('货物块不越界(前后留空 ≥ 0)',
  gaps.every(([h, t]) => h >= -1 && t >= -1),
  gaps.map(([h, t]) => `头 ${h.toFixed(0)} / 尾 ${t.toFixed(0)}`).join(' | '));

// 前后对称: 只有在"几何居中且重心仍在容差带内"同时成立时才要求对称。
// 若几何居中会让重心超带(重件扎在一端), 系统会优先保证重心合格,
// 把货块贴到一端 —— 这是有意取舍, 不是缺陷。
const symInfo = b.containers.map(c => {
  const m = S.metrics(c, cons);
  // 试算: 把货块几何居中后, 重心是否仍在带内
  const sp = { min: m.headGap, max: C.L - m.tail };
  const dGeom = C.L / 2 - (sp.min + sp.max) / 2;
  const cogGeom = m.cogX + dGeom;                    // 平移后重心
  const canSym = Math.abs(cogGeom - C.L / 2) <= m.cogBand + 1;
  return { d: Math.abs(m.headGap - m.tail), canSym, cogGeom, band: m.cogBand };
});
chk('可对称时即对称(几何居中会使重心超带的柜除外)',
  symInfo.every(s => !s.canSym || s.d <= C.L * 0.05),
  symInfo.map(s => `${s.canSym ? '可对称' : '重心优先'} 差 ${(s.d / C.L * 100).toFixed(1)}%`).join(' | '));

// 分柜均衡: 前面的柜应装满, 尾柜装余量。
// 尾柜装不满是货量不整除的必然(比如 2.7 柜的货分 3 柜), 不能算失衡;
// 真正的失衡是"重件全挤进一个柜、别的柜空着"—— 那种情况毛重会明显失衡。
const areas = b.containers.map(c => S.groundArea(c));
const grossEach = b.containers.map(c => S.metrics(c, cons).gross);
const avgGross = grossEach.reduce((s, v) => s + v, 0) / grossEach.length;
chk('载重均衡(各柜毛重与平均值偏差 ≤ 40%)',
  Math.max.apply(null, grossEach.map(v => Math.abs(v - avgGross))) <= avgGross * 0.40,
  grossEach.map(v => v.toFixed(0)).join(' / ') + ' kg (均值 ' + avgGross.toFixed(0) + ')');
// 满载: 各柜占柜长比例接近, 不会出现"一柜塞满、其余空着"
chk('各柜占柜长比例接近(最小 ≥ 80%)',
  b.containers.every(c => S.metrics(c, cons).usedL >= C.L * 0.80),
  b.containers.map(c => (S.metrics(c, cons).usedL / C.L * 100).toFixed(0) + '%').join(' / '));

console.log(`\n===== 求解器回归: 失败 ${bad} 项 =====`);
process.exit(bad ? 1 : 0);
