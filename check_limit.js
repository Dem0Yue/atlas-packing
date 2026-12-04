/* ============================================================================
 * check_limit.js —— 一次性核对: 单柜件数超过图面可读上限时, 说明栏是否给出提示
 * (不并入常规回归 —— 超过上限本身就不是现实工况)
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const S = require('./solver.js');
const D = require('./draw.js');

const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};
const C40 = { type: 'container', L: 12032, W: 2352, H: 2698, payload: 26000, name: '40尺高柜 40HQ' };

// 90 件**规格各不相同**的窄条 —— 全部塞进一柜, 序号数(种类数)远超 60 的可读上限
const rows = [];
for (let i = 0; i < 90; i++) {
  rows.push({ name: '试压件', spec: 'T-00', packType: '纸箱', mode: 'packed',
              l: 900 + i * 7, w: 170 + (i % 3) * 10, h: 180, qty: 1,
              unitGross: 30, unitNet: 27, perBox: '' });
}
const res = S.solve(rows, C40, cons, { timeBudgetMs: 8000 });
if (!res.best) { console.log('无解'); process.exit(1); }
const c = res.best.containers[0];
const plan = c.placements.map(p => ({
  pkg: { uid: p.pkg.uid, name: p.pkg.name, packType: p.pkg.packType,
         gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
  x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
}));
// 超限的处置口径已改为「自动拆成分区放大图」(GB/T 14689 分区惯例),
// 不再是「在图上打提示让人认不出号」。本测试锁死拆图行为。
const meta = { project: '上限核对', projectNo: 'LIMIT-01', date: '2026-11-30',
        containerName: '40尺高柜 40HQ', vehType: 'container', vehShort: '40HQ',
        vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN",
        tag: c.tag, drawingNo: 'LD-' + c.tag + '-01', scale: 45,
        sheetIndex: 1, sheetTotal: res.best.containers.length };
const sheets = D.renderSheets(C40, plan, cons, meta, 60, 0, 1);
const outDir = path.join(__dirname, 'preview');
const seqOf = svg => {
  const s = new Set();
  (svg.match(/<text[^>]*class="bnum"[^>]*>(\d+)<\/text>/g) || []).forEach(m => {
    s.add(m.replace(/<[^>]+>/g, ''));
  });
  return s;
};
const per = [], sets = [];
sheets.forEach(sh => {
  fs.writeFileSync(path.join(outDir, 'limit_check' + (sh.seg ? '-' + sh.seg.i : '') + '.svg'), sh.svg, 'utf8');
  const s = seqOf(sh.svg);
  sets.push(s); per.push(s.size);
});
const kinds = D.countKinds(plan);
const hasSegNote = sheets.length > 1 && sheets.every(sh => /段/.test(sh.svg));
// 各段序号必须来自**同一套全柜编号**: 并集 = 种类数, 且两段之间不重复编同一个号
const union = new Set(); sets.forEach(s => s.forEach(x => union.add(x)));
let overlap = 0;
for (let i = 0; i < sets.length; i++) for (let j = i + 1; j < sets.length; j++)
  sets[i].forEach(x => { if (sets[j].has(x)) overlap++; });
console.log(`单柜 ${c.placements.length} 件 / ${kinds} 种 → 拆成 ${sheets.length} 张, 每张序号数 ${per.join(', ')}`);
console.log(`每张序号数都在可读上限 60 以内: ${per.every(n => n <= 60) ? '是' : '否(!!)'}`);
console.log(`说明栏含分段说明: ${hasSegNote ? '有' : '没有(!!)'}`);
console.log(`各段序号并集 ${union.size} 个 = 全柜种类数 ${kinds}: ${union.size === kinds ? '是' : '否(!!)'}; 跨段重复编号 ${overlap} 个`);
const ok = sheets.length > 1 && per.every(n => n <= 60) && hasSegNote &&
           union.size === kinds && overlap === 0;
console.log('->', path.join(outDir, 'limit_check*.svg'));
process.exit(ok ? 0 : 1);
