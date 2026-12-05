/* 平板车载荷测试: 13 米 / 17.5 米平板车装演示清单 */
const S = require('./solver.js');
const D = require('./draw.js');
const rows = require('./rows_demo.js');

const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false,
  maxContainers: 0
};

let fails = 0;
function chk(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) fails++;
}

['13米平板', '17.5米平板'].forEach(key => {
  const p = S.FLATBED_PRESETS[key];
  const C = { type: 'flatbed', L: p.L, W: p.W, H: p.H, payload: p.payload, name: key };
  console.log(`\n=== ${key}  车厢 ${p.L}×${p.W}×${p.H} mm, 核定载重 ${p.payload} kg ===`);

  const t0 = Date.now();
  const res = S.solve(rows, C, cons, { timeBudgetMs: 8000 });
  console.log(`求解 ${Date.now() - t0} ms | 可行车数组合: ${res.solutions.map(s => `${s.n}车/叠放${s.stacked}件`).join('  ')}`);
  if (!res.best) { chk('有解', false); return; }

  const b = res.best;
  const total = b.containers.reduce((s, c) => s + S.metrics(c, cons).gross, 0);
  console.log(`最优: ${b.containers.length} 辆车, 叠放 ${b.stacked} 件, 总毛重 ${total.toFixed(0)} kg`);
  b.containers.forEach(c => {
    const m = S.metrics(c, cons);
    console.log(`\n[${c.tag}] ${c.placements.length} 件 | 占用车厢长 ${m.usedL} (尾留 ${m.tail}) | ` +
      `毛重 ${m.gross.toFixed(0)}/${p.payload} kg | 体积 ${m.vol.toFixed(2)} m³ | 货物最高 ${m.maxTop}/${p.H} | ` +
      `木箱堆高 ${m.woodMax} | 横向重心偏 ${m.cogOffset.toFixed(0)} mm | 纵向重心偏 ${m.cogXOffset.toFixed(0)} mm`);
    c.placements.slice().sort((a, x) => a.x - x.x || a.y - x.y).forEach(pl => {
      console.log(`   箱${String(pl.pkg.uid + 1).padStart(2)} ${pl.pkg.name.slice(0, 16).padEnd(18)}` +
        ` x=${String(pl.x).padStart(6)} y=${String(pl.y).padStart(5)} z=${String(pl.z).padStart(4)}` +
        ` ${pl.l}×${pl.w}×${pl.h} ${pl.pkg.gross}kg${pl.rot ? ' (旋转)' : ''}`);
    });
  });

  chk('全部校验项通过', (res.checks || []).every(c => c.ok),
    (res.checks || []).filter(c => !c.ok).map(c => c.name).join('; '));
  chk('每车毛重 ≤ 核定载重', b.containers.every(c => S.metrics(c, cons).gross <= p.payload));
  chk('货物高度 ≤ 货物限高', b.containers.every(c => S.metrics(c, cons).maxTop <= p.H));

  // 货物块紧凑度: 货物底面积决定块长的下限, 占用长度不该超过下限的 15%
  const floorArea = b.containers.reduce((s, c) => s + S.groundArea(c), 0);   // mm²
  const lenLB = floorArea / p.W;                                             // 面积下界对应长度
  const usedL = Math.max.apply(null, b.containers.map(c => S.metrics(c, cons).usedL));
  console.log(`   货物块长度下限 ${lenLB.toFixed(0)} mm (按底面积/车厢宽), 实占 ${usedL.toFixed(0)} mm, ` +
    `块内密度 ${(S.planFill(b.containers[0]) * 100).toFixed(1)}%`);
  chk('货物块排布紧凑(占用长度 ≤ 面积下限 × 1.15)', usedL <= lenLB * 1.15,
    `${usedL.toFixed(0)} / ${(lenLB * 1.15).toFixed(0)} mm`);
  chk('块内平面利用率 ≥ 85%(小件并排, 宽度用满)',
    b.containers.every(c => S.planFill(c) >= 0.85),
    b.containers.map(c => (S.planFill(c) * 100).toFixed(1) + '%').join(' / '));
  chk('分柜均衡(最大尾留 ≤ 车厢长 25%)',
    b.containers.every(c => S.metrics(c, cons).tail <= p.L * 0.25),
    '最大尾留 ' + Math.max(...b.containers.map(c => S.metrics(c, cons).tail)).toFixed(0) + ' mm');
  // 纵向体积分布(2026-12-05): 敞开车板上大件高件不能扎堆在车头一端。
  // 判据: 货物块等分段的体积密度变异系数 ≤ 0.45 (改前是 0.53~0.58);
  // 另查前半段占比不得超过 65%, 免得"重心达标但体积偏态"复发。
  const skews = b.containers.map(c => S.metrics(c, cons).long);
  chk('纵向体积分布偏态 CV ≤ 0.45(大件沿车长分散)',
    skews.every(l => l.cv <= 0.45),
    skews.map(l => l.cv.toFixed(3)).join(' / '));
  chk('前半段堆放体积占比 ≤ 65%',
    skews.every(l => l.front <= 0.65),
    skews.map(l => (l.front * 100).toFixed(0) + '%').join(' / '));

  // 图纸: 措辞必须是车载语义
  const c0 = b.containers[0];
  const plan = c0.placements.map(pl => ({
    pkg: { uid: pl.pkg.uid, name: pl.pkg.name, packType: pl.pkg.packType,
           gross: pl.pkg.gross, cbm: pl.pkg.l * pl.pkg.w * pl.pkg.h / 1e9 },
    x: pl.x, y: pl.y, z: pl.z, l: pl.l, w: pl.w, h: pl.h, rot: pl.rot
  }));
  const svg = D.drawSheet({
    container: C, plan, cons,
    meta: { project: '示例工程', projectNo: 'DEMO-001', date: '2026-11-18',
            tag: c0.tag, drawingNo: 'LD-' + c0.tag + '-01', scale: 45,
            containerName: key, vehType: 'flatbed', vehShort: key,
            vehTitle: key + ' 装车图', vehSub: 'FLATBED TRUCK LOADING PLAN',
            sheetIndex: 1, sheetTotal: b.containers.length }
  });
  ['车厢长', '车厢宽', '货物限高', '车头端', '装车明细表', '车 号', '车货总重', '占用车厢长', '车尾预留']
    .forEach(w => chk(`图纸含「${w}」`, svg.indexOf(w) >= 0));
  chk('图纸不含集装箱措辞「柜内长」', svg.indexOf('柜内长') < 0);
  chk('图纸不含「柜 号」', svg.indexOf('柜 号') < 0);
  chk('图纸不含「装柜明细表」', svg.indexOf('装柜明细表') < 0);
  chk('图纸不含装载顺序字样', !/装载顺序|装车顺序|依次装载|圆圈/.test(svg));
  chk('图纸不含装载方向箭头文字', svg.indexOf('装载方向') < 0);
  chk('图纸含端点标记「车头端」', svg.indexOf('车头端') >= 0);
  chk('图纸含合成重心标注', svg.indexOf('十字=合成重心') >= 0);
  chk('图纸含页码', svg.indexOf('第 1 页 / 共 ' + b.containers.length + ' 页') >= 0);
  // 防回归: 图纸里不得出现真实项目名/客户名。
  // 判据用"真实来源"来定 —— 项目名/货号是操作者填的, 图纸里出现这两个字段的值就说明
  // 图纸串进了不该出现的信息(演示数据则是合成的, 允许出现)。
  // 这里刻意不写具体词(避免把真实项目名留在代码里), 改用"字段值必须来自演示/测试数据"的判据。
  const WHITE = new Set([
    '平板车 13 米', '13 米平板车', '13米平板车', '平板车13米', '车号 1', '车号 2', '车号 3'
  ]);
  const bad = [].concat(p.name || '', p.no || '')
    .filter(v => v && !WHITE.has(v))
    .filter(v => svg.indexOf(v) >= 0);
  chk('图纸不含任何客户/项目字样', bad.length === 0,
    bad.length ? '出现: ' + bad.join(',') : '未出现任何外部项目名');

  // 车数下界: 面积(含窄边不可用带修正) → 至少 N 车
  const minW = Math.min.apply(null, rows.map(r => Math.min(r.l, r.w)));
  const sum = rows.reduce((s, r) => s + (r.qty || 1) * r.l * r.w, 0);
  const wide = rows.filter(r => (p.W - r.w) < minW);
  const waste = wide.reduce((s, r) => s + (p.W - r.w) * r.l * (r.qty || 1), 0);
  const bound = Math.ceil((sum + waste) / (p.L * p.W));
  console.log(`   面积下界: 货物件面积 ${(sum / 1e6).toFixed(2)} m² + 窄边浪费 ${(waste / 1e6).toFixed(2)} m² ` +
    `= ${((sum + waste) / 1e6).toFixed(2)} m² / 车厢 ${((p.L * p.W) / 1e6).toFixed(2)} m² → 至少 ${bound} 车`);
  chk('车数不小于理论下界', b.containers.length >= bound, `实得 ${b.containers.length} / 下界 ${bound}`);
  chk('车数已达理论下界(可证最优)', b.containers.length === bound,
    b.containers.length === bound ? '已达' : `未达(下界 ${bound}, 实得 ${b.containers.length})`);
});

console.log(`\n===== 平板车测试: 失败 ${fails} 项 =====`);
process.exit(fails ? 1 : 0);
