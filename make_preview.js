/* ============================================================================
 * make_preview.js —— 生成 preview/stress/ 下的压力测试图纸
 *
 * preview/ 根目录下的 6 张示例图纸与 3 张「示例输出_*.svg」由 test_draw.js 生成;
 * 压力测试场景的 13 张由本脚本生成。两者不重叠, 不会互相覆盖。
 *
 * 全部使用合成演示数据, 不含任何真实客户或项目信息。
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const S = require('./solver.js');
const D = require('./draw.js');
const STRESS = require('./rows_stress.js');
const STRESS_NAME = {
  denseMid: '中等箱', manyMixed: '混合件', narrowStrip: '窄长件',
  stacked: '可叠放木箱', tinyFill: '小件'
};

const CONS = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};
const C40 = Object.assign({ type: 'container', name: '40尺高柜 40HQ' }, S.CONTAINER_PRESETS['40HQ高柜']);

function planOf(c) {
  return c.placements.map(p => ({
    pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
           gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
    x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
  }));
}
function write(file, svg) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, svg, 'utf8');
  console.log('->', path.relative(__dirname, file), (svg.length / 1024).toFixed(0) + ' KB');
}

const stressDir = path.join(__dirname, 'preview', 'stress');
Object.keys(STRESS).forEach(key => {
  const rows = STRESS[key];
  const res = S.solve(rows, C40, CONS, { timeBudgetMs: 10000 });
  if (!res.best) { console.log('stress/' + key, '无解, 跳过'); return; }
  // 按段出图: 单柜序号(种类)过多时拆成多张 A3 (与界面同一口径)
  const plans = res.best.containers.map(c => planOf(c));
  const counts = plans.map(pl => D.sheetCount(C40, pl, 60, 45));
  const totalSheets = counts.reduce((a, b) => a + b, 0);
  let no = 0;
  res.best.containers.forEach((c, i) => {
    const meta = {
      project: '压力测试 ' + (STRESS_NAME[key] || key), projectNo: 'STRESS', date: '2026-11-30',
      tag: c.tag, drawingNo: 'LD-' + c.tag + '-01', scale: 45,
      containerName: C40.name, vehType: 'container', vehShort: '40HQ',
      vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN"
    };
    const sheets = D.renderSheets(C40, plans[i], CONS, meta, 60, no, totalSheets);
    no += sheets.length;
    sheets.forEach(sh => write(path.join(stressDir, key + '_' + sh.key + '.svg'), sh.svg));
  });
});

