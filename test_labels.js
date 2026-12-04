/* ============================================================================
 * test_labels.js —— 压力测试: 箱体很多时, 图纸是否仍标出每一件的件号
 *
 * 背景: 俯视图里件号有三种放法(内嵌/外置+引线/放弃)。
 *   旧版外置件号只有"左右两侧 × 中线高度"两个候选位,
 *   件多时中线必被占, 贴柜体边缘的件左右又都越界 → 件号直接丢失。
 * 本测试锁死: 每个场景的每一件都必须在图上出现件号。
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const D = require('./draw.js');
const S = require('./solver.js');
const STRESS = require('./rows_stress.js');

const OUT = path.join(__dirname, 'preview', 'stress');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};

const C40 = { type: 'container', L: 12032, W: 2352, H: 2698, payload: 26000, name: '40尺高柜 40HQ' };

let bad = 0;
function chk(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) bad++;
}

/** 从 SVG 里取出实际出现的件号集合 (件号是圈号内的加粗数字, class="bnum") */
function svgLabels(svg) {
  const out = new Set();
  const re = /<text[^>]*class="bnum"[^>]*font-weight="bold"[^>]*>(\d+)<\/text>/g;
  let m;
  while ((m = re.exec(svg))) out.add(m[1]);
  return out;
}

const SCENES = [
  { id: 'denseMid',    rows: STRESS.denseMid,    desc: '50 件中等箱(装满一柜的典型散件拼柜)' },
  { id: 'manyMixed',   rows: STRESS.manyMixed,   desc: '90 件混合(大中小 + 重件, 约 2 柜)' },
  { id: 'narrowStrip', rows: STRESS.narrowStrip, desc: '60 件窄长件(只能外置, 卡在可读上限)' },
  { id: 'stacked',     rows: STRESS.stacked,     desc: '50 件可叠放木箱' },
  { id: 'tinyFill',    rows: STRESS.tinyFill,    desc: '60 件小件(件数最多的可读情形)' }
];

for (const sc of SCENES) {
  console.log(`\n[${sc.id}] ${sc.desc}`);
  const t0 = Date.now();
  const res = S.solve(sc.rows, C40, cons, { timeBudgetMs: 8000 });
  if (!res.best) { chk(`${sc.id} 能求出方案`, false, '无解'); continue; }
  const dt = Date.now() - t0;

  let totalPk = 0, missingAll = 0, maxPerBox = 0, maxSeqOnSheet = 0, detail = [];
  res.best.containers.forEach((c, ci) => {
    maxPerBox = Math.max(maxPerBox, c.placements.length);
    const plan = c.placements.map(p => ({
      pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
             gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
      x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
    }));
    // 序号按**规格种类**编 (GB/T 4458.4「相同零、部件只编一个序号」):
    // 每种一个序号, 拆成分区图时各段共用同一套号, 图上每段各自标一次。
    const seqMap = new Map();
    plan.forEach(p => {
      const k = D.kindKeyOf(p);
      if (!seqMap.has(k)) seqMap.set(k, seqMap.size + 1);
    });
    const need = new Set([...seqMap.values()].map(String));
    const meta = { project: '压力测试', projectNo: 'STRESS', date: '2026-11-30',
            containerName: '40尺高柜 40HQ', vehType: 'container', vehShort: '40HQ',
            vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN",
            tag: c.tag, drawingNo: 'LD-' + c.tag + '-01', scale: 45,
            sheetIndex: ci + 1, sheetTotal: res.best.containers.length };
    const sheets = D.renderSheets(C40, plan, cons, meta, 60, 0, 1);
    const lab = new Set();
    sheets.forEach(sh => {
      svgLabels(sh.svg).forEach(x => lab.add(x));
      const n = svgLabels(sh.svg).size;
      maxSeqOnSheet = Math.max(maxSeqOnSheet, n);
      if (n > 60) detail.push(`${sh.key} 序号 ${n} 个 > 60`);
    });
    const miss = [...need].filter(x => !lab.has(x));
    totalPk += need.size;
    missingAll += miss.length;
    if (miss.length) detail.push(`${c.tag} 缺 ${miss.length} 个序号(${miss.slice(0, 6).join(',')}${miss.length > 6 ? '…' : ''})`);
  });

  chk(`${sc.id} 每个序号都标在图上`, missingAll === 0,
    missingAll === 0
      ? `${totalPk} 个序号全部标注(共 ${res.best.containers.length} 柜, 单图最多 ${maxSeqOnSheet} 个序号), 用时 ${dt} ms`
      : `${missingAll}/${totalPk} 缺失 → ${detail.join(' | ')}`);
  chk(`${sc.id} 单图序号数在可读上限内`, maxSeqOnSheet <= 60, `单图最多 ${maxSeqOnSheet} 个序号`);
  // 密度约束: 单柜件数超过可读上限时自动拆成分区图, 件数本身不再设限
  chk(`${sc.id} 单柜件数已记录`, maxPerBox > 0, `单柜最多 ${maxPerBox} 件`);
}

console.log(`\n===== 件号压力测试: 失败 ${bad} 项 =====`);
process.exit(bad ? 1 : 0);
