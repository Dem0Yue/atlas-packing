/* ============================================================================
 * make_pdf.js —— 生成示例输出 PDF (A3 横向): 图纸页 + 装柜明细表页
 *
 * 流程: 演示数据 → 求解 → 出 SVG 图纸页 → 出明细表页 → 拼成打印用 HTML
 *       再由 Chrome 无头 --print-to-pdf 转成矢量 PDF (见 usage 说明)。
 * 明细表页与网页端 ui.js 的 buildTablePages 同一套算法 (draw.js 的 drawTableSheets)。
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');
const S = require('./solver.js');
const D = require('./draw.js');
const rows = require('./rows_demo.js');

const OUT = path.join(__dirname, 'preview');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);

const cons = {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
};

const PW = 420, PH = 297;                       // A3 横向
const pages = [];                               // [{svg, w, h}]

const V_CON = { short: '40HQ', occ: '占用柜长', tail: '尾部余量', gross: '总重', top: '最高点', tbl: '装柜明细表' };
const V_FB  = { short: '13米平板车', occ: '占用车长', tail: '尾部余量', gross: '总重', top: '最高点', tbl: '装车明细表' };

function build(C, V, vehMeta, prefix) {
  const res = S.solve(rows, C, cons, { timeBudgetMs: 6000 });
  if (!res.best) { console.error('无解', prefix); return; }
  console.log(`[${prefix}] ${res.best.containers.length} 载具`);

  // ---- 明细表分页预排(页眉要标"本柜第 N/M 页"与"全册第 K/T 页") ----
  const perPage = D.tableRowsPerPage({ w: PW, h: PH });
  const pageCounts = res.best.containers.map(c => Math.max(1, Math.ceil(c.placements.length / perPage)));
  const bookTotal = pageCounts.reduce((a, b) => a + b, 0);
  let bookIndex = 0;

  res.best.containers.forEach((c, ci) => {
    const plan = c.placements.map(p => ({
      pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
             gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
      x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
    }));
    const svg = D.drawSheet({
      container: C, plan, cons,
      meta: Object.assign({
        project: '示例工程', projectNo: 'DEMO-001', date: '2026-11-30',
        tag: c.tag, drawingNo: 'LD-' + c.tag + '-01', scale: 45,
        sheetIndex: ci + 1, sheetTotal: res.best.containers.length
      }, vehMeta())
    });
    pages.push({ svg, w: PW, h: PH });

    // ---- 明细表页 ----
    // 明细栏(按规格种类) + 坐标表(逐件起点), 与网页端 ui.js 同一套口径
    const m = S.metrics(c, cons);
    const seqMap = new Map();
    plan.forEach(pp => {
      const k = D.kindKeyOf(pp);
      if (!seqMap.has(k)) seqMap.set(k, seqMap.size + 1);
    });
    const tkinds = [], titems = [], seen = {};
    plan.forEach(pp => {
      const seq = seqMap.get(D.kindKeyOf(pp));
      let kd = tkinds.find(x => x.seq === seq);
      if (!kd) {
        kd = { seq, name: pp.pkg.name || '—', spec: pp.pkg.spec || '', pack: pp.pkg.packType,
               dim: `${pp.l}×${pp.w}×${pp.h}`, qty: 0, gross: pp.pkg.gross, cbm: 0 };
        tkinds.push(kd);
      }
      kd.qty++;
      kd.cbm = +(kd.cbm + (pp.pkg.cbm || 0)).toFixed(2);   // 用已算好的单件体积(m³)
      seen[seq] = (seen[seq] || 0) + 1;
      titems.push({ seq, no: seen[seq], x: pp.x, y: pp.y, z: pp.z,
                    mode: (pp.z > 0 ? '叠放' : '平铺') + (pp.rot ? ' 旋转' : '') });
    });
    tkinds.sort((a, b) => a.seq - b.seq);
    const summary = [
      `${c.tag} ${V.short}：${c.placements.length} 件，${V.occ} ${m.usedL.toFixed(0)}/${C.L} mm，` +
      `${V.tail} ${m.tail.toFixed(0)} mm，${V.gross} ${m.gross.toFixed(0)}/${C.payload} kg，` +
      `${V.top} ${m.maxTop.toFixed(0)}/${C.H} mm`,
      `纵向重心偏中线 ${m.cogXOffset.toFixed(0)} mm（容差 ±${m.cogBand.toFixed(0)} mm，${m.cogXOk ? '合格' : '超差'}）　` +
      `横向重心偏中线 ${m.cogOffset.toFixed(0)} mm　体积 ${m.vol.toFixed(2)} m³　叠放 ${m.stacked} 件`
    ];
    const tpages = D.drawTableSheets({
      kinds: tkinds, items: titems,
      size: { w: PW, h: PH },
      meta: {
        title: `${c.tag} ${V.short} ${V.tbl}`,
        project: '示例工程', projectNo: 'DEMO-001', date: '2026-11-30',
        vehName: C.name, summary,
        pageIndex: ci + 1, pageTotal: res.best.containers.length,
        bookIndex, bookTotal
      }
    });
    bookIndex += pageCounts[ci];
    tpages.forEach(s => pages.push({ svg: s, w: PW, h: PH }));
  });
}

build({ type: 'container', L: 12032, W: 2352, H: 2698, payload: 26000, name: '40尺高柜 40HQ' },
  V_CON,
  () => ({ containerName: '40尺高柜 40HQ', vehType: 'container', vehShort: '40HQ',
           vehTitle: '40HQ 装箱图', vehSub: "40' HIGH CUBE CONTAINER STOWAGE PLAN" }),
  'container');

const fb = S.FLATBED_PRESETS['13米平板'];
build({ type: 'flatbed', L: fb.L, W: fb.W, H: fb.H, payload: fb.payload, name: '13米平板车' },
  V_FB,
  () => ({ containerName: '13米平板车', vehType: 'flatbed', vehShort: '13米平板车',
           vehTitle: '13米平板车 装车图', vehSub: '13 m FLATBED TRUCK LOADING PLAN' }),
  'flatbed13');

const html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>@page{size:420mm 297mm;margin:0}
html,body{margin:0;padding:0}
.pg{width:${PW}mm;height:${PH}mm;page-break-after:always;break-after:page;overflow:hidden}
.pg:last-child{page-break-after:auto}
.pg svg{width:${PW}mm;height:${PH}mm;display:block}
</style></head><body>
${pages.map(p => `<div class="pg">${p.svg}</div>`).join('\n')}
</body></html>`;
const hp = path.join(OUT, 'print_a3.html');
fs.writeFileSync(hp, html, 'utf8');
console.log(`  -> ${hp}  ${pages.length} 页 (${(html.length / 1024 / 1024).toFixed(2)} MB)`);

// 逐页拆成独立 SVG, 供无头浏览器逐页出图再拼 PDF (Chrome 直接 print-to-pdf 会把
// 中文字体整份嵌进 PDF, 18 页就有 140MB; 逐页出图拼装后只有几 MB)
const PD = path.join(OUT, 'pdfpages');
if (!fs.existsSync(PD)) fs.mkdirSync(PD);
pages.forEach((p, i) => {
  const n = String(i + 1).padStart(2, '0');
  fs.writeFileSync(path.join(PD, `p${n}.svg`), p.svg, 'utf8');
});
console.log(`  -> ${PD}  ${pages.length} 个 SVG`);
