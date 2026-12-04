/* ============================================================================
 * make_visual.js —— 生成 preview/visual/ 下的「出图质量专项」图纸
 *
 * 数据集见 rows_visual.js: 极小件 / 三位数序号 / 超长文字 /
 * 混合包装归并边界 / 叠放 / 平板车极限。
 * 全部合成数据, 不含任何真实客户或项目信息。
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const S = require('./solver.js');
const D = require('./draw.js');
const VR = require('./rows_visual.js');

const NAME = {
  vTiny: '极小件', vSeq3: '150种规格', vLongTxt: '超长文字',
  vMixed: '混合包装', vStack: '叠放工况', vFlat: '平板车极限'
};
const CONS = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};
const C40 = Object.assign({ type: 'container', name: '40尺高柜 40HQ' }, S.CONTAINER_PRESETS['40HQ高柜']);
const FLAT = Object.assign({ type: 'flatbed', name: '17.5米平板车' }, S.FLATBED_PRESETS['17.5米平板']);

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

const outDir = path.join(__dirname, 'preview', 'visual');
Object.keys(VR).forEach(key => {
  const rows = VR[key];
  const isFlat = key === 'vFlat';
  const veh = isFlat ? FLAT : C40;
  if (isFlat && (!veh || !veh.L)) { console.log(key, '平板车预设缺失, 跳过'); return; }
  const t0 = Date.now();
  const res = S.solve(rows, veh, CONS, { timeBudgetMs: 15000 });
  const ms = Date.now() - t0;
  if (!res.best) { console.log(key, '无解, 跳过'); return; }
  console.log('\n== ' + key + ' (' + NAME[key] + ') 求解 ' + ms + ' ms, ' +
    res.best.containers.length + ' 台, 装入 ' + res.best.totalPlaced + '/' + rows.length + ' 件');
  const plans = res.best.containers.map(planOf);
  const counts = plans.map(pl => D.sheetCount(veh, pl, 60, 45));
  const totalSheets = counts.reduce((a, b) => a + b, 0);
  let no = 0;
  res.best.containers.forEach((c, i) => {
    const meta = {
      project: '出图质量 ' + (NAME[key] || key), projectNo: 'VISUAL', date: '2026-12-04',
      tag: c.tag, drawingNo: 'VS-' + c.tag + '-01', scale: 45,
      containerName: veh.name, vehType: veh.type, vehShort: isFlat ? '17.5m' : '40HQ',
      vehTitle: (isFlat ? '17.5m 平板车' : '40HQ') + ' 装箱图',
      vehSub: isFlat ? 'FLATBED 17.5M LOADING PLAN' : "40' HIGH CUBE CONTAINER STOWAGE PLAN"
    };
    const sheets = D.renderSheets(veh, plans[i], CONS, meta, 60, no, totalSheets);
    no += sheets.length;
    sheets.forEach(sh => write(path.join(outDir, key + '_' + sh.key + '.svg'), sh.svg));
  });
});
