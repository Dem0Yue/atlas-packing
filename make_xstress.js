/* ============================================================================
 * make_xstress.js —— 生成 preview/xstress/ 下的极限压力图纸
 *
 * 只写 preview/xstress/, 与 test_draw.js(preview/*.svg) 和
 * make_preview.js(preview/stress/) 互不覆盖。
 * 全部为合成演示数据, 不含任何真实客户或项目信息。
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const S = require('./solver.js');
const D = require('./draw.js');
const XS = require('./rows_xstress.js');
const NAME = {
  x200small: '200件小件', x150tiny: '150件微小件',
  x120strip: '120件窄长条', x90cube: '90件立方'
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

const outDir = path.join(__dirname, 'preview', 'xstress');
fs.mkdirSync(outDir, { recursive: true });

Object.keys(XS).forEach(key => {
  const rows = XS[key];
  const t0 = Date.now();
  const res = S.solve(rows, C40, CONS, { timeBudgetMs: 20000 });
  const ms = Date.now() - t0;
  if (!res.best) { console.log(key, '无解, 跳过'); return; }
  console.log(`\n== ${key} (${NAME[key]}) 求解 ${ms} ms, ${res.best.containers.length} 柜, 装入 ${res.best.totalPlaced}/${rows.length} 件`);
  // 按段出图: 单柜序号(种类)过多时拆成多张 A3 (与界面同一口径)
  const plans = res.best.containers.map(c => planOf(c));
  const counts = plans.map(pl => D.planSegments(pl, 60).length);
  const totalSheets = counts.reduce((a, b) => a + b, 0);
  let no = 0;
  res.best.containers.forEach((c, i) => {
    const meta = {
      project: '极限压力 ' + (NAME[key] || key), projectNo: 'XSTRESS', date: '2026-12-04',
      tag: c.tag, drawingNo: 'XS-' + c.tag + '-01', scale: 45,
      containerName: C40.name, vehType: 'container', vehShort: '40HQ',
      vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN"
    };
    const sheets = D.renderSheets(C40, plans[i], CONS, meta, 60, no, totalSheets);
    no += sheets.length;
    sheets.forEach(sh => {
      const file = path.join(outDir, key + '_' + sh.key + '.svg');
      fs.writeFileSync(file, sh.svg, 'utf8');
      console.log('  ->', path.relative(__dirname, file), (sh.svg.length / 1024).toFixed(0) + ' KB',
        '件数', c.placements.length, sh.seg ? ('段 ' + sh.seg.i + '/' + sh.seg.n) : '');
    });
  });
});
