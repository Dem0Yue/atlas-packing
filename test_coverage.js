/* ==========================================================================
 * test_coverage.js —— 硬门槛: 图上**每个件框都必须有号**
 *
 * 背景(2026-12-04 用户指出): 旧版按 GB/T 4458.4 前半句执行, 只标"代表件",
 * 于是同种规格的其它件在图上一个号都没有 —— 读图的人看到大片无号箱体,
 * 根本认不出是哪一件 (实测 container_A 俯视 43 个件框只有 18 个号)。
 * 标准后半句「必要时多处出现的相同零、部件允许重复标注」才是图面的正确口径。
 *
 * 本测试逐柜核对: 每一件要么在本图上拿到圈号, 要么被明确移交到局部放大图
 * (号在放大图上标)。两者都不算漏标; 都不满足才算失败。
 *
 * 数据来源: draw.js 出图时埋的 labelCover / deferredCover (uid 级别)。
 * =========================================================================*/
const path = require('path');
const D = require('./draw.js');
const S = require('./solver.js');
const STRESS = require('./rows_stress.js');
const VISUAL = require('./rows_visual.js');
const XSTRESS = require('./rows_xstress.js');
const DEMO = require('./rows_demo.js');

const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};
const C40 = { type: 'container', L: 12032, W: 2352, H: 2698, payload: 26000, name: '40尺高柜 40HQ' };
const FLAT = Object.assign({ type: 'flatbed', name: '17.5米平板车' }, S.FLATBED_PRESETS['17.5米平板']);

let bad = 0;
function chk(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) bad++;
}

/** 跑一柜, 返回覆盖统计 */
function coverOf(rows, veh) {
  const C = veh || C40;
  const res = S.solve(rows, C, cons, { timeBudgetMs: 8000 });
  if (!res.best) return null;
  let total = 0, labeled = 0, deferred = 0, missing = [], segBad = [];
  res.best.containers.forEach((c, ci) => {
    const plan = c.placements.map(p => ({
      pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
             gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
      x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
    }));
    const seqMap = new Map();
    plan.forEach(p => {
      const k = D.kindKeyOf(p);
      if (!seqMap.has(k)) seqMap.set(k, seqMap.size + 1);
    });
    const meta = { project: '覆盖率', projectNo: 'COV-01', date: '2026-12-04',
            containerName: C.name, vehType: 'container', vehShort: '40HQ',
            vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN",
            tag: c.tag, drawingNo: 'LD-' + c.tag + '-01', scale: 45,
            sheetIndex: ci + 1, sheetTotal: res.best.containers.length };
    // 拆图硬约束: 单张 A3 的件数不得超过 PIECES_PER_SHEET_MAX(60)
    const segs = D.planSegments(plan, 60);
    segs.forEach((sg, si) => {
      if (sg.items.length > 60) segBad.push('段' + (si + 1) + '件数' + sg.items.length + '>60');
    });
    const sheets = D.renderSheets(C, plan, cons, meta, 60, 0, 1);
    // 全柜的件 uid 集合(按种类判重: 同一 uid 只算一件)
    const allUids = new Set(plan.map(p => p.pkg.uid));
    // 本柜各图(主图 + 局部放大图)合并后的覆盖情况
    const gotLabel = new Set(), gotDeferred = new Set();
    sheets.forEach(sh => {
      const m = sh.meta || {};
      (m.labelCover || []).forEach(c => (c.uids || []).forEach(u => gotLabel.add(u)));
      (m.deferredCover || []).forEach(arr => arr.forEach(u => gotDeferred.add(u)));
    });
    // 严格口径: 被移交到放大区的件, 必须在**放大图上真的拿到号**,
    // 光"移交"不算数(否则放大图漏标也会被放过)。
    const deferredButUnlabeled = [...gotDeferred].filter(u => !gotLabel.has(u));
    total += allUids.size;
    deferredButUnlabeled.forEach(u => missing.push(u + '(放大图未标号)'));
    labeled += allUids.size - [...allUids].filter(u => !gotLabel.has(u) && !gotDeferred.has(u)).length;
    [...allUids].forEach(u => {
      if (!gotLabel.has(u) && !gotDeferred.has(u)) missing.push(u);
    });
  });
  return { total, labeled, missing, segBad };
}

console.log('');
console.log('=== 覆盖率门槛: 每个件框都必须有号 ===');
const SCENES = [
  { id: 'demo',        rows: DEMO },
  { id: 'denseMid',    rows: STRESS.denseMid },
  { id: 'manyMixed',   rows: STRESS.manyMixed },
  { id: 'narrowStrip', rows: STRESS.narrowStrip },
  { id: 'stacked',     rows: STRESS.stacked },
  { id: 'tinyFill',    rows: STRESS.tinyFill }
];
Object.keys(XSTRESS).forEach(k => SCENES.push({ id: 'x_' + k, rows: XSTRESS[k] }));
Object.keys(VISUAL).forEach(k => {
  if (Array.isArray(VISUAL[k])) SCENES.push({
    id: 'v_' + k, rows: VISUAL[k], veh: (k === 'vFlat' ? FLAT : C40)
  });
});

SCENES.forEach(sc => {
  const r = coverOf(sc.rows, sc.veh);
  if (!r) { chk(`${sc.id} 覆盖`, false, '无解'); return; }
  chk(`${sc.id} 每个件都有号`, r.missing.length === 0,
    r.missing.length === 0
      ? `${r.total} 件全部有号`
      : `缺 ${r.missing.length} 件(${r.missing.slice(0, 8).join(',')})`);
  chk(`${sc.id} 单张图纸件数 ≤ 60`, r.segBad.length === 0,
    r.segBad.length === 0 ? '所有分段均 ≤ 60 件' : r.segBad.slice(0, 4).join(';'));
});

console.log('');
console.log(`===== 覆盖率门槛: 失败 ${bad} 项 =====`);
process.exit(bad ? 1 : 0);
