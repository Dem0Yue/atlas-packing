/* ============================================================================
 * 工程制图模块 draw.js —— 纯 SVG 字符串生成, 无 DOM 依赖, 无 AI/网络依赖
 * A3 横向 (420 x 297 mm), 比例可调 (默认 1:45, 超出版面自动降级并注明)
 *   图框(含装订边) / 俯视图 / 纵剖面图 / 横断面图 x2 / 分段尺寸链
 *   / 装柜明细表 / 图例 / 说明 / 标题栏
 *
 * 字号体系(单位 pt, 1pt = 0.3528mm):
 *   工程图数字高度不小于 2.5mm, 故最小字号 7pt (=2.47mm 字高, 视觉等效 2.5mm)
 *   视图标题 12 / 图名 15 / 尺寸 8 / 件号 9 / 表格 7.5 / 说明 7 / 标题栏 7~8
 *
 * 版面分区(纸面 mm, 左下为原点):
 *   x 25~410 / y 10~287 图框;  x 0~25 装订边
 *   俯视图 + 纵剖面图 : 左侧 x=30 起, 自 y=268 向下
 *   横断面 x2 + 图例  : 右侧 x=348~410
 *   装柜明细表       : 左下 x=30~250, y=14~88
 *   说明             : 右下 x=258~410, y=60~93
 *   标题栏           : 右下角 x=258~410, y=12~58
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.装箱Draw = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PW = 420, PH = 297;               // A3 横向 (mm)
  const PT = 0.3528;                      // 1pt = 0.3528 mm
  const FONT = "'Microsoft YaHei','微软雅黑','SimHei','DengXian',sans-serif";

  /* ------------------------------ 字号体系 ------------------------------ */
  const FS = {
    drawTitle: 15,    // 图名
    viewTitle: 12,    // 视图标题 (俯视图 / 纵剖面图)
    secTitle: 8,      // 横断面标题
    sub: 8,           // 英文副题 / 计量单位
    dim: 8,           // 尺寸文字
    dimMin: 7,        // 尺寸文字下限
    label: 9,         // 件号标注
    name: 7,          // 品名标注
    tblHead: 7.5,     // 表头
    tbl: 7.5,         // 表格内容
    tblMin: 7,        // 表格内容下限
    note: 8.5,         // 说明
    noteTitle: 9,      // 说明标题
    tbName: 9.5,      // 标题栏 图名
    tbKey: 7,         // 标题栏 字段名
    tbVal: 7.5,       // 标题栏 字段值
    tbValBig: 8,      // 标题栏 重点值
    legend: 7.5       // 图例
  };

  /* ------------------------------ 版面常量 ------------------------------ */
  /** 单柜件数的图面可读上限: 超过后件号只能定位、认不出号, 说明栏会提示以明细表为准 */
  const LABEL_READABLE_MAX = 60;
  const L = {
    frameL: 25, frameR: 410, frameT: 287, frameB: 10,   // 图框内边界
    bindL: 25,                                          // 装订边
    viewX: 46, viewTop: 264,                            // 左侧视图区(留出左侧尺寸链空间)
    tableX: 30, tableTop: 88, tableBot: 14,             // 明细表
    tblTitleY: 95,                                      // 明细表标题基线
    noteX: 258, noteTop: 100, noteTitleY: 98, noteBot: 58, // 说明(标题基线高于文本区顶)
    tbX: 258, tbY: 12, tbW: 152, tbH: 46                // 标题栏
  };

  /* ------------------------------ 工具函数 ------------------------------ */
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fx = v => (Math.round(v * 100) / 100);
  const fy = v => (Math.round((PH - v) * 100) / 100);   // 纸面左下原点 → SVG 左上原点
  const f = (v, n) => { const p = Math.pow(10, n || 0); return Math.round(v * p) / p; };
  const mm = pt => pt * PT;                             // pt → mm

  /** 文本水平包围盒 (按对齐方式): start 向右延伸, end 向左延伸, middle 居中 */
  function anchorBox(tx, w, anchor) {
    if (anchor === 'end') return [tx - w, tx];
    if (anchor === 'start') return [tx, tx + w];
    return [tx - w / 2, tx + w / 2];
  }

  /** 估算文本宽度(mm): 中文按 1em, 西文按 0.55em(窄字符 0.30em) */
  function textW(s, sizePt) {
    const em = mm(sizePt);
    let w = 0;
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c === 32) w += 0.28 * em;
      else if (c < 128) w += (/[ilj.,'!:;|()\[\]]/.test(ch) ? 0.32 : (ch === '%' ? 0.90 : 0.55)) * em;
      else w += em;
    }
    return w;
  }
  /** 超宽截断为 … */
  function ellipsize(s, maxMm, sizePt) {
    s = String(s == null ? '' : s);
    if (maxMm <= 0) return '';
    if (textW(s, sizePt) <= maxMm) return s;
    const ell = '…';
    let out = '';
    for (const ch of s) {
      if (textW(out + ch + ell, sizePt) > maxMm) break;
      out += ch;
    }
    return out + ell;
  }
  /** 中英混排自动折行 (西文单词尽量不拆) */
  function wrapText(s, maxMm, sizePt) {
    const out = [];
    String(s == null ? '' : s).split('\n').forEach(para => {
      const tokens = para.match(/[A-Za-z0-9.%×÷≥≤\-\/()]+|\s+|[\s\S]/g) || [];
      let cur = '', curW = 0;
      tokens.forEach(t => {
        const w = textW(t, sizePt);
        if (curW + w > maxMm && cur.trim() !== '') {
          out.push(cur.replace(/\s+$/, ''));
          cur = ''; curW = 0;
          if (/^\s+$/.test(t)) return;
        }
        cur += t; curW += w;
      });
      out.push(cur.replace(/\s+$/, ''));
    });
    return out;
  }

  /* ------------------------------ SVG 基元 ------------------------------ */
  function rect(o) {
    const a = o.a || {};
    return `<rect x="${fx(o.x)}" y="${fy(o.y + o.h)}" width="${fx(o.w)}" height="${fx(o.h)}"` +
      ` fill="${a.fill || 'none'}"${a.stroke ? ` stroke="${a.stroke}"` : ''}` +
      `${a.sw ? ` stroke-width="${a.sw}"` : ''}${a.ls ? ` stroke-dasharray="${a.ls}"` : ''}` +
      `${a.op ? ` opacity="${a.op}"` : ''}/>`;
  }
  function line(o) {
    const a = o.a || {};
    return `<line x1="${fx(o.x1)}" y1="${fy(o.y1)}" x2="${fx(o.x2)}" y2="${fy(o.y2)}"` +
      ` stroke="${a.stroke || '#000'}"${a.sw ? ` stroke-width="${a.sw}"` : ''}` +
      `${a.ls ? ` stroke-dasharray="${a.ls}"` : ''}${a.cap ? ` stroke-linecap="${a.cap}"` : ''}` +
      `${a.marker ? ` marker-end="${a.marker}"` : ''}/>`;
  }
  function poly(pts, a) {
    a = a || {};
    const d = pts.map(p => `${fx(p[0])},${fy(p[1])}`).join(' ');
    return `<polygon points="${d}" fill="${a.fill || '#000'}" stroke="${a.stroke || 'none'}"` +
      `${a.sw ? ` stroke-width="${a.sw}"` : ''}/>`;
  }
  function circle(o) {
    const a = o.a || {};
    return `<circle cx="${fx(o.x)}" cy="${fy(o.y)}" r="${fx(o.r)}" fill="${a.fill || 'none'}"` +
      `${a.stroke ? ` stroke="${a.stroke}"` : ''}${a.sw ? ` stroke-width="${a.sw}"` : ''}/>`;
  }
  function text(o) {
    const a = o.a || {};
    const size = f(mm(a.size || 7), 2);
    const anchor = a.anchor === 'middle' ? 'middle' : (a.anchor === 'end' ? 'end' : 'start');
    const base = a.baseline === 'center' ? 'central' : (a.baseline === 'top' ? 'text-before-edge' : 'alphabetic');
    const rot = a.rot ? ` transform="rotate(${a.rot} ${fx(o.x)} ${fy(o.y)})"` : '';
    const bx = a.bbox ? ` paint-order="stroke" stroke="#fff" stroke-width="${f((a.bboxW || 1.6), 2)}" stroke-linejoin="round"` : '';
    const lines = String(o.s == null ? '' : o.s).split('\n');
    const open = `<text x="${fx(o.x)}" y="${fy(o.y)}" font-family="${FONT}" font-size="${size}"` +
      ` fill="${a.fill || '#000'}" text-anchor="${anchor}" dominant-baseline="${base}"` +
      `${a.weight ? ` font-weight="${a.weight}"` : ''}${rot}${bx}>`;
    if (lines.length === 1) return open + esc(lines[0]) + '</text>';
    const lh = mm(a.size || 7) * (a.lineHeight || 1.5);
    let inner = '';
    lines.forEach((p, i) => { inner += `<tspan x="${fx(o.x)}" y="${fy(o.y - i * lh)}">${esc(p)}</tspan>`; });
    return open + inner + '</text>';
  }

  /** 填充 + 剖面线 + 边框 (分层绘制, 避免剖面线压住边框) */
  function hatchedBox(O, x, y, w, h, hatchId) {
    if (h <= 0 || w <= 0) return;
    O.push(rect({ x, y, w, h, a: { fill: '#efefef' } }));
    O.push(rect({ x, y, w, h, a: { fill: `url(#${hatchId})` } }));
    O.push(rect({ x, y, w, h, a: { stroke: '#000', sw: 0.8 } }));
  }

  /* ------------------------------ 尺寸标注 ------------------------------ */
  /** 水平尺寸线; above=true 文字在线上方, false 在下方; fitOnly=true 时文字放不下就省略 */
  function dimH(O, x0, x1, y, label, fs, extFrom, above, fitOnly, bboxW) {
    if (Math.abs(x1 - x0) < 1e-6) return;
    const bw = bboxW || 1.5;
    O.push(line({ x1: x0, y1: y, x2: x1, y2: y, a: { sw: 0.45 } }));
    [x0, x1].forEach(xx => O.push(line({ x1: xx, y1: y - 0.6, x2: xx + 0.8, y2: y + 0.6, a: { sw: 0.7 } })));
    if (extFrom != null) [x0, x1].forEach(xx => O.push(line({ x1: xx, y1: extFrom, x2: xx, y2: y, a: { sw: 0.3 } })));
    // 放不下就省略: 白描边也要留在段内, 否则光晕会压到相邻段的数字
    if (fitOnly && textW(label, fs || FS.dim) + bw > Math.abs(x1 - x0) + 0.4) return;
    O.push(text({ x: (x0 + x1) / 2, y: y + (above === false ? -1.2 : 1.2), s: label,
      a: { size: fs || FS.dim, anchor: 'middle', baseline: above === false ? 'top' : 'bottom', bbox: true, bboxW: bw } }));
  }
  /** 垂直尺寸线; left=true 文字在左侧; fitOnly=true 时文字放不下就省略 */
  function dimV(O, y0, y1, x, label, fs, extFrom, left, fitOnly) {
    if (Math.abs(y1 - y0) < 1e-6) return;
    O.push(line({ x1: x, y1: y0, x2: x, y2: y1, a: { sw: 0.45 } }));
    [y0, y1].forEach(yy => O.push(line({ x1: x - 0.6, y1: yy, x2: x + 0.6, y2: yy + 0.8, a: { sw: 0.7 } })));
    if (extFrom != null) [y0, y1].forEach(yy => O.push(line({ x1: x, y1: yy, x2: extFrom, y2: yy, a: { sw: 0.3 } })));
    // 文字必须完整放得下才画 —— 余量要算进白描边光晕, 否则相邻两段的数字会互相接触
    if (fitOnly && textW(label, fs || FS.dim) + 1.6 > Math.abs(y1 - y0) + 0.4) return;
    O.push(text({ x: x + (left === false ? 1.0 : -1.0), y: (y0 + y1) / 2, s: label,
      a: { size: fs || FS.dim, anchor: left === false ? 'start' : 'end', baseline: 'center', rot: -90, bbox: true, bboxW: 1.5 } }));
  }
  /** 分段尺寸链: 过窄的分段自动合并, 避免尺寸文字互相压叠
   *  判据与 check_overlap.py 同口径 —— 两个相邻数字各按自身白描边光晕外扩后不得相交。
   *  做法: ① 段内放得下自己的数字 → 独立成段; 放不下 → 并入待合并组;
   *        ② 相邻两段的数字仍相碰 → 合并两段, 直到不再相碰。
   *  字号: 自 FS.dim 逐级降到 FS.dimMin(7pt), 取「分段数最多」的那一档,
   *        保证在不动用工程字高下限的前提下尽量保留分段信息。 */
  const CHAIN_HALO = 1.2;                    // 尺寸链数字的白描边(略细于常规尺寸, 便于密集排布)
  function buildChain(bl, S, size) {
    // ① 逐段判定独立 / 待合并
    const segs = [];
    let pend = null;
    const flush = () => { if (pend) { segs.push({ a: pend.a, b: pend.b, lab: String(f(pend.b - pend.a, 0)) }); pend = null; } };
    bl.forEach(b => {
      const w = (b.b - b.a) * S, lab = String(f(b.b - b.a, 0));
      if (textW(lab, size) + CHAIN_HALO <= w) { flush(); segs.push({ a: b.a, b: b.b, lab }); }
      else { pend = pend ? { a: pend.a, b: b.b } : { a: b.a, b: b.b }; }
    });
    flush();
    // ② 相邻数字相碰 → 合并
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < segs.length - 1; i++) {
        const A = segs[i], B = segs[i + 1];
        const lw = textW(A.lab, size), tw = textW(B.lab, size);
        const d = Math.abs(((B.a + B.b) - (A.a + A.b)) / 2) * S;
        if (d < (lw + tw) / 2 + CHAIN_HALO) {
          segs.splice(i, 2, { a: A.a, b: B.b, lab: String(f(B.b - A.a, 0)) });
          changed = true; break;
        }
      }
    }
    return segs;
  }
  function dimChain(O, x0, bl, S, y, fs) {
    const top = fs || FS.dim;
    let best = null;
    for (let s = top; s >= FS.dimMin; s--) {
      const segs = buildChain(bl, S, s);
      if (!best || segs.length > best.segs.length) best = { segs, size: s };
      if (segs.length === bl.length) break;      // 每一段都能独立标, 不必再降字号
    }
    best.segs.forEach(s => {
      const xa = x0 + s.a * S, xb = x0 + s.b * S;
      dimH(O, xa, xb, y, s.lab, best.size, null, true, true, CHAIN_HALO);
    });
  }

  /* ------------------------------ 几何辅助 ------------------------------ */
  function bays(plan, CL) {
    const set = new Set([0, CL]);
    plan.forEach(p => { set.add(p.x); set.add(p.x + p.l); });
    const edges = Array.from(set).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const a = edges[i], b = edges[i + 1], mid = (a + b) / 2;
      out.push({ a, b, items: plan.filter(p => p.x - 1e-6 <= mid && mid <= p.x + p.l + 1e-6) });
    }
    return out;
  }
  function bands(items, startKey, lenKey) {
    if (!items.length) return [];
    const set = new Set();
    items.forEach(p => { set.add(p[startKey]); set.add(p[startKey] + p[lenKey]); });
    const edges = Array.from(set).sort((a, b) => a - b);
    const out = [];
    for (let i = 0; i < edges.length - 1; i++) {
      const a = edges[i], b = edges[i + 1], mid = (a + b) / 2;
      out.push({ a, b, items: items.filter(p =>
        p[startKey] - 1e-6 <= mid && mid <= p[startKey] + p[lenKey] + 1e-6) });
    }
    return out;
  }
  const HATCH = { '木箱': 'hWood', '铁托': 'hIron', '铁架': 'hFrame' };
  const hatchOf = p => HATCH[p.packType] || 'hFrame';
  const packCn = p => ({ '木箱': '木箱', '铁托': '铁托', '铁架': '铁架', '纸箱': '纸箱', '散货': '散货' }[p.packType] || p.packType);

  /* ---------------------- 载具措辞表(集装箱 / 平板车) ---------------------- */
  const TERMS = {
    container: {
      box: '柜', long: '柜内长', wide: '柜内宽', high: '柜内高', top: '柜内最高件',
      head: '柜门端', tbl: '装柜明细表',
      id: '柜号', occ: '占用柜长', occShort: '占柜长', tail: '柜尾预留', gross: '柜毛重',
      tip: '重件置于载具中部；装载时铺垫木、绑扎加固。'
    },
    flatbed: {
      box: '车厢', long: '车厢长', wide: '车厢宽', high: '货物限高', top: '货物最高件',
      head: '车头端', tbl: '装车明细表',
      id: '车号', occ: '占用车厢长', occShort: '占车厢长', tail: '车尾预留', gross: '车货总重',
      tip: '重件置于车厢中部；装载时铺垫木、绑扎加固。'
    }
  };

  /* ============================== 主绘制 ============================== */
  /**
   * ctx = {
   *   container:{L,W,H,payload,name},
   *   plan:[{pkg:{uid,name,packType,gross,cbm}, x,y,z,l,w,h, rot}],
   *   cons:{...}, meta:{project, date, tag, no, scale}
   * }
   */
  function drawSheet(ctx) {
    const C = ctx.container, plan = ctx.plan || [], cons = ctx.cons || {}, meta = ctx.meta || {};
    const CL = C.L, CW = C.W, CH = C.H;
    const T = TERMS[meta.vehType === 'flatbed' ? 'flatbed' : 'container'];   // 载具措辞
    const O = [];

    /* ---------- 统计 ---------- */
    const gross = plan.reduce((s, p) => s + p.pkg.gross, 0);
    const cbm = plan.reduce((s, p) => s + p.pkg.cbm, 0);
    // 货物块跨度 (纵向平移后与位置无关) 与两端空档
    let blkMin = Infinity, blkMax = -Infinity;
    plan.forEach(p => {
      blkMin = Math.min(blkMin, p.x); blkMax = Math.max(blkMax, p.x + p.l);
    });
    if (!isFinite(blkMin)) { blkMin = 0; blkMax = 0; }
    const blkLen = blkMax - blkMin;
    const headGap = blkMin;                    // 柜门端 / 车头端 空档
    const tailGap = CL - blkMax;               // 柜尾 / 车尾 空档
    const used = blkLen;
    const gzmax = plan.length ? Math.max(...plan.map(p => p.z + p.h)) : 0;
    const stackN = plan.filter(p => p.z > 0).length;
    let woodMax = 0;
    (function () {
      // 木箱堆码总高: 只统计真正叠起来的竖列 (组内 ≥2 件) —— 与求解器 metrics() 同口径
      const woods = plan.filter(p => p.pkg.packType === '木箱');
      const par = woods.map((_, i) => i);
      const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
      for (let i = 0; i < woods.length; i++) for (let j = i + 1; j < woods.length; j++) {
        const a = woods[i], b = woods[j];
        if (a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.w && b.y < a.y + a.w) {
          const ra = find(i), rb = find(j); if (ra !== rb) par[rb] = ra;
        }
      }
      const grp = {};
      woods.forEach((p, i) => { (grp[find(i)] = grp[find(i)] || []).push(p); });
      Object.values(grp).forEach(g => {
        if (g.length < 2) return;
        woodMax = Math.max(woodMax, Math.max(...g.map(p => p.z + p.h)) - Math.min(...g.map(p => p.z)));
      });
    })();

    /* ---------- 合成重心 (三维) 与利用率指标 ---------- */
    const tw = plan.reduce((s, p) => s + p.pkg.gross, 0);
    const cogX = tw ? plan.reduce((s, p) => s + p.pkg.gross * (p.x + p.l / 2), 0) / tw : 0;
    const cogY = tw ? plan.reduce((s, p) => s + p.pkg.gross * (p.y + p.w / 2), 0) / tw : 0;
    const cogZ = tw ? plan.reduce((s, p) => s + p.pkg.gross * (p.z + p.h / 2), 0) / tw : 0;
    const utilL = used / CL * 100;                                  // 长度利用率
    const utilV = cbm / ((CL * CW * CH) / 1e9) * 100;               // 体积利用率 (cbm 为 m³)
    const utilW = C.payload > 0 ? gross / C.payload * 100 : 0;      // 重量利用率 (载重上限为 0 时不出现 Infinity)
    // 纵向重心容差带 —— 与求解器 cogBandOf() 同口径: 比例, 0 = 要求正中, 非法值回落默认
    let cogBandFrac = 0.10;
    if (cons.cogBand !== undefined && cons.cogBand !== null && isFinite(+cons.cogBand)) {
      const cf = +cons.cogBand;
      if (cf >= 0) cogBandFrac = cf;
    }
    const cogBand = CL * cogBandFrac;
    const cogXOff = cogX - CL / 2;
    const cogXOk = Math.abs(cogXOff) <= cogBand + 1e-6;

    /* ---------- 比例自适应 (超出版面自动降级) ----------
       比例按整数档位选取, 保证图纸标注比例与实际绘制比例完全一致;
       同时保证俯视图右侧留得出图例条宽度, 图例不会挤到说明栏。 */
    const userScale = Math.max(1, Math.round(+meta.scale || 45));
    const SEC_DIMS = 22;                       // 每个视图组的固定高度(尺寸链+标题)
    const LEGEND_MIN = 26;                     // 右侧图例条最小净宽 (mm)
    let scale = userScale;
    // 循环上限按"所需比例"动态给: 再多迭代也放不下时, 必须带着已知不满足的版面退出,
    // 否则会在一个放不下的比例上死转 200 次还画不出可读的图。
    const maxScale = Math.min(999, Math.max(userScale + 20, Math.ceil((CL + CW) / 3.2) + 10));
    for (let k = 0; k < maxScale; k++) {
      const St = 1 / scale;
      const rightColW = CW * St + 18;          // 横断面 + 尺寸链 + 间隙
      const availW = (L.frameR - rightColW - 8) - L.viewX;
      const availH = (L.viewTop - 100) - (CW + CH) * St - 2 * SEC_DIMS;
      const stripW = (L.frameR - 1.2 - 9.4) - (L.viewX + 4) - (CL + CW) * St;  // 图例条净宽
      if (CL * St <= availW && availH >= 0 && stripW >= LEGEND_MIN) break;
      scale++;
    }
    const S = 1 / scale;
    // 比例自动降级不写进图面 —— 图面只呈现最终比例(标题栏「比例」栏), 不暴露内部排版过程

    /* ---------- 图框 ---------- */
    O.push(rect({ x: 0, y: 0, w: PW, h: PH, a: { fill: '#fff', stroke: '#000', sw: 1.8 } }));
    O.push(rect({ x: 10, y: 10, w: PW - 20, h: PH - 20, a: { stroke: '#000', sw: 0.9 } }));
    O.push(rect({ x: L.bindL, y: 10, w: PW - 10 - L.bindL, h: PH - 20, a: { stroke: '#000', sw: 0.9 } }));

    /* ================= 俯视图 ================= */
    const planX = L.viewX, planTop = L.viewTop;
    const planW = CL * S, planH = CW * S;
    const planBot = planTop - planH;
    O.push(rect({ x: planX, y: planBot, w: planW, h: planH, a: { stroke: '#000', sw: 1.1 } }));

    // 同一占位的多件合并标注, 避免叠字
    const pgroups = {};
    plan.forEach(p => {
      const k = f(p.x, 1) + '_' + f(p.y, 1) + '_' + f(p.l, 1) + '_' + f(p.w, 1);
      (pgroups[k] = pgroups[k] || []).push(p);
    });
    // 合成重心位置先算出来: 件号 / 品名 / 「重心」文字都要避开它, 否则互相压字
    const cogPt = tw > 0 ? { x: planX + cogX * S, y: planBot + cogY * S, r: 4.6 } : null;
    const planTexts = [];                                   // 俯视图已排文字的包围盒
    const unlabeled = [];                                   // 俯视图排不下件号的件(进索引表)
    const clashLabels = [];                                 // 实在避不开、件号与邻号局部叠压的件
    const labelRecs = [];                                   // 全部件号定位结果(最后统一出图并做冲突修复)
    // 文字带白描边(halo), 避让时必须留出光晕宽度, 否则后画的字会把先画的字"切断"。
    // 件号用 bboxW=2.2 的粗描边(比品名的 1.7 粗), 故件号之间的避让按 2.2 口径算,
    // 否则两个相邻件的号会各差一点点刚好压上(实测「箱100」x「箱103」压 0.6 mm)。
    const HALO = 0.8;
    const LBL_HALO = 1.8;
    // 件号之间除白描边外再留的净距(mm): 两个号的光晕刚好贴上时, 视觉上仍像压字,
    // 故在光晕口径上再加 1mm 净距。件号本身不因此丢失 —— 放不下时另有兜底位。
    const CLEAR = 0.0;
    const hitBox = (x0, x1, y0, y1, b) => !(x1 + HALO < b.x0 - HALO || x0 - HALO > b.x1 + HALO ||
                                           y1 + HALO < b.y0 - HALO || y0 - HALO > b.y1 + HALO);
    // 件号专用的互相避让判定: 与 check_overlap.py 同口径 ——
    //   双方各自的字形盒各外扩"自己的白描边的一半", 相交即判重叠。
    //   (不能把双方 halo 各算两遍, 也不能固定用一个值: 外置号 halo 2.2 / 兜底号 2.0)
    const lblHit = (x0, x1, y0, y1, b, myHalo) => {
      const mo = ((myHalo != null ? myHalo : LBL_HALO) + CLEAR) / 2;
      const mb = ((b.halo != null ? b.halo : LBL_HALO) + CLEAR) / 2;
      return !(x1 + mo < b.x0 - mb || x0 - mo > b.x1 + mb ||
               y1 + mo < b.y0 - mb || y0 - mo > b.y1 + mb);
    };
    const cogHit = (x0, x1, y0, y1) => cogPt &&
      hitBox(x0, x1, y0, y1, { x0: cogPt.x - cogPt.r, x1: cogPt.x + cogPt.r, y0: cogPt.y - cogPt.r, y1: cogPt.y + cogPt.r });
    // 件号/品名之间的互斥判定: 品名白描边 1.7, 件号 1.8, 双方各外扩一半(与 check_overlap.py 同口径)
    const nameHit = (x0, x1, y0, y1, b, myHalo) => {
      const mo = (myHalo != null ? myHalo : LBL_HALO) / 2, mb = 1.7 / 2;
      return !(x1 + mo < b.x0 - mb || x0 - mo > b.x1 + mb ||
               y1 + mo < b.y0 - mb || y0 - mo > b.y1 + mb);
    };
    // 件号与其他已排文字的冲突面积(mm²): 双方各按"自己的"白描边一半外扩, 与 check_overlap.py 同口径。
    // 候选位用尽仍冲突时取冲突面积最小的一处 —— 件号绝不丢, 压字减到最少。
    const conflictArea = (x0, x1, y0, y1, myHalo) => {
      const mo = ((myHalo != null ? myHalo : LBL_HALO) + CLEAR) / 2;
      let s = 0;
      for (const b of planTexts) {
        const mb = ((b.halo != null ? b.halo : 1.7) + CLEAR) / 2;
        const ix = Math.min(x1 + mo, b.x1 + mb) - Math.max(x0 - mo, b.x0 - mb);
        const iy = Math.min(y1 + mo, b.y1 + mb) - Math.max(y0 - mo, b.y0 - mb);
        if (ix > 0 && iy > 0) s += ix * iy;
      }
      return s;
    };
    // 所有货物矩形(纸面坐标): 外置件号必须落在空白处, 不能压到别的箱体上
    const cargoRects = Object.values(pgroups).map(b => ({
      x0: planX + b.x * S, x1: planX + (b.x + b.l) * S,
      y0: planBot + b.y * S, y1: planBot + (b.y + b.w) * S
    }));
    const overCargo = (x0, x1, y0, y1) => cargoRects.some(r =>
      !(x1 <= r.x0 || x0 >= r.x1 || y1 <= r.y0 || y0 >= r.y1));
    Object.values(pgroups).forEach(items => {
      const b = items[0];
      const X = planX + b.x * S, Y = planBot + b.y * S, W = b.l * S, H = b.w * S;
      O.push(rect({ x: X, y: Y, w: W, h: H, a: { fill: '#efefef', stroke: '#000', sw: 0.8 } }));
      const hasStack = items.some(p => p.z > 0);
      if (hasStack) O.push(rect({ x: X, y: Y, w: W, h: H, a: { stroke: '#000', sw: 0.8, ls: '1.2 0.8' } }));
      const hits = (x0, x1, y0, y1) => cogHit(x0, x1, y0, y1);
      const uids = items.map(p => p.pkg.uid + 1);
      // 件号: 纯序号, 不加"箱"字 —— 少一个字, 宽度省一半, 拥挤时不容易丢号
      const label = uids.length === 1 ? String(uids[0]) : uids[0] + '+' + uids.slice(1).join('+');
      // 件号字号分级: 窄件放不下 9pt 时逐级降到工程下限 7pt。
      //   (工程图数字高度不小于 2.5mm, 7pt 字高 2.47mm 已是下限, 不能再小)
      //   旧版固定 9pt + 只有"外置左右中线"两个候选位, 箱体一多就整批丢件号。
      const LBL_SIZES = [FS.label, 8, 7];
      const fits = (x0, x1, y0, y1, bw, bh) =>
        x0 >= X + 0.2 && x1 <= X + W - 0.2 && y0 >= Y + 0.2 && y1 <= Y + H - 0.2;
      // 品名先排, 件号再避让 —— 两者不得叠字, 也都不得压在角标/重心上
      let nameBox = null;
      if (W >= 22 && H >= 11) {
        const nm = ellipsize(items[0].pkg.name || '', W - 2.0, FS.name);
        const nw = textW(nm || '', FS.name), nh = mm(FS.name) / 2;
        if (nm && nw <= W - 1.6) {
          for (const dy of [H >= 12 ? -3.8 : 0, 3.8, -8.0, 8.0, -12.2, 12.2]) {
            const ny = Y + H / 2 + dy;
            const bb = { x0: X + W / 2 - nw / 2, x1: X + W / 2 + nw / 2, y0: ny - nh, y1: ny + nh };
            if (!fits(bb.x0, bb.x1, bb.y0, bb.y1)) continue;
            if (hits(bb.x0, bb.x1, bb.y0, bb.y1)) continue;
            // 品名之间也不得叠字
            if (planTexts.some(b => b.lbl ? lblHit(bb.x0, bb.x1, bb.y0, bb.y1, b, 1.7) : nameHit(bb.x0, bb.x1, bb.y0, bb.y1, b, 1.7))) continue;
            O.push(text({ x: X + W / 2, y: ny, s: nm,
              a: { size: FS.name, anchor: 'middle', baseline: 'center', bbox: true, bboxW: 1.7 } }));
            nameBox = bb; planTexts.push(bb);
            break;
          }
        }
      }
      // 件号候选位: 居中 / 居中下移 / 居中上移 / 更远 / 四角
      const cands = [
        { tx: X + W / 2, ty: Y + H / 2 + 1.6, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 - 3.8, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 + 3.8, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 - 8.0, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 + 8.0, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 - 12.2, anchor: 'middle' },
        { tx: X + W / 2, ty: Y + H / 2 + 12.2, anchor: 'middle' },
        { tx: X + W - 0.4, ty: Y + 0.4, anchor: 'end' },
        { tx: X + W - 0.4, ty: Y + H - 0.4, anchor: 'end' },
        { tx: X + 0.4, ty: Y + 0.4, anchor: 'start' },
        { tx: X + 0.4, ty: Y + H - 0.4, anchor: 'start' }
      ];
      /* 件号只定位、最后统一出图: 这样才能在全部件号定位后做一轮"冲突修复",
         把仍与邻号相压的件号挪到别的候选位 —— 逐个就地排版必然出现"后放的号把先放的号挤掉"。*/
      const addRec = (kind, sz, cd, box, halo) => {
        const rec = { kind, sz, cd, box, halo, X, Y, W, H, label };
        labelRecs.push(rec);
        planTexts.push({ x0: box.x0, x1: box.x1, y0: box.y0, y1: box.y1, lbl: true, halo, rec });
        return rec;
      };
      let lab = null, labFallback = null;
      // 逐级降字号试排: 9pt → 8pt → 7pt(工程下限)。
      // 先把大字号能放下的排掉, 排不下的窄件用小字号, 避免整批丢件号。
      for (const sz of LBL_SIZES) {
        const lw = textW(label, sz);
        const lh = mm(sz) / 2;
        if (lw <= W - 0.8) {
          // 本字号的回退位: 盒内放得下、只压重心(不压品名)的位置 —— 重心是白圆, 压一点无妨
          for (const cd of cands) {
            const [x0, x1] = anchorBox(cd.tx, lw, cd.anchor);
            const y0 = cd.ty - lh, y1 = cd.ty + lh;
            if (!fits(x0, x1, y0, y1)) continue;
            if (nameBox && nameHit(x0, x1, y0, y1, nameBox, LBL_HALO)) continue;
            // 回退位也必须避开已排的件号(否则两个号会压在一起)
            if (planTexts.some(b => b.lbl ? lblHit(x0, x1, y0, y1, b, LBL_HALO) : nameHit(x0, x1, y0, y1, b, LBL_HALO))) continue;
            if (!labFallback) labFallback = { cd, sz };
            if (hits(x0, x1, y0, y1)) continue;
            lab = { cd, sz }; break;
          }
          if (lab) break;
        }
      }
      // 实在避不开(盒内全被品名占) → 用回退位: 宁可轻微压重心白圆, 也不丢件号
      if (!lab && labFallback) lab = labFallback;
      if (lab) {
        // 保底位也必须避开重心白圆 —— 否则件号会被不透明白圆整块擦掉
        const lws = textW(label, lab.sz), lhs = mm(lab.sz) / 2;
        const [lx0, lx1] = anchorBox(lab.cd.tx, lws, lab.cd.anchor);
        if (hits(lx0, lx1, lab.cd.ty - lhs, lab.cd.ty + lhs)) lab = null;
      }
      if (lab) {
        const lws = textW(label, lab.sz), lhs = mm(lab.sz) / 2;
        const [x0, x1] = anchorBox(lab.cd.tx, lws, lab.cd.anchor);
        addRec('in', lab.sz, lab.cd, { x0, x1, y0: lab.cd.ty - lhs, y1: lab.cd.ty + lhs }, LBL_HALO);
      } else {
        // 件号放不进箱体内部(窄件)或内部无空位时: 改用"外置件号 + 引线" ——
        //   否则件长 < ~260 mm 的件在三个视图里全部丢失件号, 图上认不出是哪件。
        //   外置位必须落在**空白处**: 压到别的箱体上会让人误以为那是那个箱子的编号。
        //   候选位: 左右两侧 × 多个高度(中线/上/下/贴近上下边) —— 只给"中线"一个高度时,
        //   箱体一多中线必然被占, 整批件号丢失。
        const OUT_SIZES = [FS.label, 8, 7];
        let outChosen = null;
        // 候选位: 左右两侧(多高度) + 上下两侧(纵向引出)。
        // 横向密集时(相邻箱体贴在一起)左右两侧必然抢位, 纵向引出才有空间 ——
        // 这也是工程图处理密集件号的常规做法。
        // 高度取 7 档(含越过箱体上下边), 件号密集时可上下拉开, 不至于全挤在一行。
        const outCands = (lw, lh) => {
          const list = [];
          for (const frac of [0.5, 0.25, 0.75, 0.0, 1.0, -0.5, 1.5]) {
            list.push({ tx: X - 1.4, ty: Y + H * frac, anchor: 'end', dir: 'h' });
            list.push({ tx: X + W + 1.4, ty: Y + H * frac, anchor: 'start', dir: 'h' });
          }
          // 纵向引出: 号放在箱体正上方/正下方, 引线竖直连到箱体边
          for (const [dy, anchor] of [[-(H / 2 + lh + 1.0), 'middle'], [(H / 2 + lh + 1.0), 'middle']]) {
            list.push({ tx: X + W / 2, ty: Y + H / 2 + dy, anchor, dir: 'v' });
          }
          return list;
        };
        let bestT = null, bestC = null;      // bestT: 零冲突但压箱体; bestC: 冲突面积最小
        for (const sz of OUT_SIZES) {
          const lw = textW(label, sz);
          const lh = mm(sz) / 2;
          const outs = outCands(lw, lh);
          for (const cd of outs) {
            const [x0, x1] = anchorBox(cd.tx, lw, cd.anchor);
            const y0 = cd.ty - lh, y1 = cd.ty + lh;
            // 外置件号允许伸出箱体, 但不得越出柜体轮廓, 也不得压住重心/品名
            if (x0 < planX + 0.4 || x1 > planX + planW - 0.4) continue;
            if (y0 < planBot + 0.4 || y1 > planTop - 0.4) continue;
            if (hits(x0, x1, y0, y1)) continue;
            if (nameBox && nameHit(x0, x1, y0, y1, nameBox, LBL_HALO)) continue;
            const conf = conflictArea(x0, x1, y0, y1, LBL_HALO);
            if (conf > 0) { if (!bestC || conf < bestC.conf) bestC = { cd, sz, x0, x1, y0, y1, conf }; continue; }
            if (overCargo(x0, x1, y0, y1)) { if (!bestT) bestT = { cd, sz, x0, x1, y0, y1, conf: 0 }; continue; }
            outChosen = { cd, sz, x0, x1, y0, y1, conf: 0 };
            break;
          }
          if (outChosen) break;
        }
        // 严格位排不下 → 退而求其次: 允许压箱体(用引线指明归属), 但仍不与邻号相压;
        // 再不行就取冲突面积最小的一处, 并在说明栏注明。
        if (!outChosen) outChosen = bestT || bestC;
        if (outChosen && outChosen.conf > 0) clashLabels.push(label);
        if (outChosen) {
          addRec('out', outChosen.sz, outChosen.cd,
            { x0: outChosen.x0, x1: outChosen.x1, y0: outChosen.y0, y1: outChosen.y1 }, LBL_HALO);
        } else {
          // 四周全是别的箱体、连外置都排不下时: 宁可把号压在**本箱体**内部(带白底保证可读),
          // 也不能丢件号 —— 丢了号, 图上就认不出是哪件, 等于信息丢失。
          // 压的是本箱体自己的边线(不是邻居的号), 配合白底可读, 且号与件的对应关系明确。
          // 位置在本箱体内上下微调, 避开已排的件号与品名。
          const sz = 7;
          const lws = textW(label, sz), lhs = mm(sz) / 2;
          const cxo = X + W / 2;
          const dys = [0, 2.6, -2.6, 5.2, -5.2, 7.8, -7.8];
          let cyo = Y + H / 2, cyoConf = Infinity;
          for (const dy of dys) {
            const cy = Y + H / 2 + dy;
            const bx0 = cxo - lws / 2, bx1 = cxo + lws / 2;
            const by0 = cy - lhs, by1 = cy + lhs;
            const conf = conflictArea(bx0, bx1, by0, by1, 2.0);
            if (conf < cyoConf) { cyoConf = conf; cyo = cy; }
            if (conf === 0) break;
          }
          if (cyoConf > 0) clashLabels.push(label);
          addRec('fb', sz, { tx: cxo, ty: cyo, anchor: 'middle', dir: 'in' },
            { x0: cxo - lws / 2, x1: cxo + lws / 2, y0: cyo - lhs, y1: cyo + lhs }, 2.0);
          unlabeled.push({ label, x: cxo, y: cyo });
        }
      }
    });

    /* ============ 件号冲突修复 ============
       逐个就地排版时, 后放的号会把先放的号挤到冲突位。这里在全部件号定位后统一修一轮:
       冲突面积大的先挪, 逐个换候选位, 直到该号与所有其它文字都不相压。*/
    const conflictWithOthers = (rec, box) => {
      let s = 0;
      for (const b of planTexts) {
        if (b.rec === rec) continue;
        let mo, mb, ix, iy;
        if (b.lbl) {
          mo = (rec.halo + CLEAR) / 2; mb = (b.halo + CLEAR) / 2;
        } else {
          mo = rec.halo / 2; mb = 1.7 / 2;      // 品名白描边 1.7
        }
        ix = Math.min(box.x1 + mo, b.x1 + mb) - Math.max(box.x0 - mo, b.x0 - mb);
        iy = Math.min(box.y1 + mo, b.y1 + mb) - Math.max(box.y0 - mo, b.y0 - mb);
        if (ix > 0 && iy > 0) s += ix * iy;
      }
      return s;
    };
    const moveCands = (rec, sz) => {
      const lh = mm(sz) / 2;
      const list = [];
      for (const cd of [
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 + 1.6, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 - 3.8, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 + 3.8, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 - 8.0, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 + 8.0, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 - 12.2, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W / 2, ty: rec.Y + rec.H / 2 + 12.2, anchor: 'middle', dir: 'in' },
        { tx: rec.X + rec.W - 0.4, ty: rec.Y + 0.4, anchor: 'end', dir: 'in' },
        { tx: rec.X + rec.W - 0.4, ty: rec.Y + rec.H - 0.4, anchor: 'end', dir: 'in' },
        { tx: rec.X + 0.4, ty: rec.Y + 0.4, anchor: 'start', dir: 'in' },
        { tx: rec.X + 0.4, ty: rec.Y + rec.H - 0.4, anchor: 'start', dir: 'in' }
      ]) list.push(cd);
      for (const frac of [0.5, 0.25, 0.75, 0.0, 1.0, -0.5, 1.5, -1.1, 2.1,
                          0.35, 0.65, 0.12, 0.88, -0.25, 1.25, -0.8, 1.8]) {
        list.push({ tx: rec.X - 1.4, ty: rec.Y + rec.H * frac, anchor: 'end', dir: 'h' });
        list.push({ tx: rec.X + rec.W + 1.4, ty: rec.Y + rec.H * frac, anchor: 'start', dir: 'h' });
      }
      // 绝对偏移档: 箱体上下各再让出 1.4/2.8/4.2/5.6mm, 给密集件号更多可落子的行
      for (const off of [-5.6, -4.2, -2.8, -1.4, 1.4, 2.8, 4.2, 5.6]) {
        list.push({ tx: rec.X - 1.4, ty: rec.Y + off, anchor: 'end', dir: 'h' });
        list.push({ tx: rec.X + rec.W + 1.4, ty: rec.Y + off, anchor: 'start', dir: 'h' });
        list.push({ tx: rec.X + rec.W / 2, ty: rec.Y + off, anchor: 'middle', dir: 'v' });
      }
      list.push({ tx: rec.X + rec.W / 2, ty: rec.Y - lh - 1.0, anchor: 'middle', dir: 'v' });
      list.push({ tx: rec.X + rec.W / 2, ty: rec.Y + rec.H + lh + 1.0, anchor: 'middle', dir: 'v' });
      return list;
    };
    const tryMove = (rec) => {
      // 必要时连字号一起降(9→8→7): 窄一点更容易在密集处找到空位
      const sizes = rec.sz >= FS.label ? [FS.label, 8, 7] : (rec.sz > 7 ? [rec.sz, 7] : [7]);
      // 两轮: 第一轮不压任何箱体; 实在无位才允许压箱体(靠引线 + 归属圆点区分是哪件的号)
      for (const allowCargo of [false, true]) {
        for (const sz of sizes) {
          const lw = textW(rec.label, sz), lh = mm(sz) / 2;
          for (const cd of moveCands(rec, sz)) {
            const [x0, x1] = anchorBox(cd.tx, lw, cd.anchor);
            const y0 = cd.ty - lh, y1 = cd.ty + lh;
            if (cd.dir === 'in') {
              if (!(x0 >= rec.X + 0.2 && x1 <= rec.X + rec.W - 0.2 &&
                    y0 >= rec.Y + 0.2 && y1 <= rec.Y + rec.H - 0.2)) continue;
            } else {
              if (x0 < planX + 0.4 || x1 > planX + planW - 0.4 || y0 < planBot + 0.4 || y1 > planTop - 0.4) continue;
              if (!allowCargo && overCargo(x0, x1, y0, y1)) continue;
            }
            if (cogHit(x0, x1, y0, y1)) continue;
            if (conflictWithOthers(rec, { x0, x1, y0, y1 }) > 0) continue;
            rec.cd = cd; rec.sz = sz;
            rec.box = { x0, x1, y0, y1 };
            const ent = planTexts.find(b => b.rec === rec);
            if (ent) { ent.x0 = x0; ent.x1 = x1; ent.y0 = y0; ent.y1 = y1; ent.halo = rec.halo; }
            return true;
          }
        }
      }
      return false;
    };
    // 冲突面积大的先挪, 避免先挪的又把别人挤到冲突位
    const conflicted = labelRecs.map(r => ({ r, c: conflictWithOthers(r, r.box) }))
      .filter(o => o.c > 0).sort((a, b) => b.c - a.c);
    let moved = 0;
    conflicted.forEach(o => { if (tryMove(o.r)) moved++; });
    // 挪不动的记入说明栏(件号不丢, 只是局部叠压)
    clashLabels.length = 0;
    labelRecs.forEach(r => { if (conflictWithOthers(r, r.box) > 0) clashLabels.push(r.label); });

    /* ============ 件号统一出图(放在所有箱体之后, 保证号不被后画的箱体盖住) ============ */
    labelRecs.forEach(rec => {
      const cd = rec.cd;
      if (rec.kind === 'out') {
        // 引线: 箱体中心 → 件号边缘; 归属箱体上点一个实心圆点作为锚。
        const cx = rec.X + rec.W / 2, cy = rec.Y + rec.H / 2;
        if (cd.dir === 'v') {
          const edgeY = cd.ty < cy ? rec.Y + rec.H : rec.Y;
          O.push(line({ x1: cx, y1: edgeY, x2: cd.tx, y2: cd.ty, a: { stroke: '#000', sw: 0.4 } }));
          O.push(circle({ x: cx, y: edgeY, r: 0.7, a: { fill: '#000', stroke: 'none' } }));
        } else {
          const lx = cd.anchor === 'end' ? rec.box.x1 : rec.box.x0;
          O.push(circle({ x: cx, y: cy, r: 0.7, a: { fill: '#000', stroke: 'none' } }));
          O.push(line({ x1: cx, y1: cy, x2: lx, y2: cd.ty, a: { stroke: '#000', sw: 0.4 } }));
        }
      }
      O.push(text({ x: cd.tx, y: cd.ty, s: rec.label,
        a: { size: rec.sz, weight: 'bold', anchor: cd.anchor, baseline: 'center', bbox: true, bboxW: rec.halo } }));
    });

    // 合成重心 (十字圆标): 配载图须标出偏载位置
    if (tw > 0) {
      const gx = cogPt.x, gy = cogPt.y;
      O.push(circle({ x: gx, y: gy, r: 2.1, a: { fill: '#fff', stroke: '#8b0000', sw: 0.7 } }));
      O.push(line({ x1: gx - 2.1, y1: gy, x2: gx + 2.1, y2: gy, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: gx, y1: gy - 2.1, x2: gx, y2: gy + 2.1, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: gx - 4.4, y1: gy, x2: gx - 2.8, y2: gy, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: gx + 2.8, y1: gy, x2: gx + 4.4, y2: gy, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: gx, y1: gy - 4.4, x2: gx, y2: gy - 2.8, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: gx, y1: gy + 2.8, x2: gx, y2: gy + 4.4, a: { stroke: '#8b0000', sw: 0.5 } }));
      const gl = '重心';
      const gw = textW(gl, FS.name), gh = mm(FS.name) / 2;
      // 「重心」文字候选位: 右/左/上/下 及斜向, 避开所有件号、品名
      const gcands = [
        { x: gx + 5.4, y: gy, anchor: 'start' },
        { x: gx - 5.4, y: gy, anchor: 'end' },
        { x: gx, y: gy - 5.4, anchor: 'middle' },
        { x: gx, y: gy + 5.4, anchor: 'middle' },
        { x: gx + 5.4, y: gy - 3.8, anchor: 'start' },
        { x: gx + 5.4, y: gy + 3.8, anchor: 'start' },
        { x: gx - 5.4, y: gy - 3.8, anchor: 'end' },
        { x: gx - 5.4, y: gy + 3.8, anchor: 'end' }
      ];
      let gp = null;
      for (const c of gcands) {
        const [x0, x1] = anchorBox(c.x, gw, c.anchor);
        const y0 = c.y - gh, y1 = c.y + gh;
        if (x0 < planX + 0.4 || x1 > planX + planW - 0.4) continue;
        if (y0 < planBot + 0.4 || y1 > planTop - 0.4) continue;
        if (planTexts.some(b => hitBox(x0, x1, y0, y1, b))) continue;
        gp = c; break;
      }
      if (!gp) gp = gcands[0];
      O.push(text({ x: gp.x, y: gp.y, s: gl,
        a: { size: FS.name, weight: 'bold', anchor: gp.anchor, baseline: 'center',
             fill: '#8b0000', bbox: true, bboxW: 1.7 } }));
    }

    // 柜门端标记 (x=0 在左, 标于柜体上方净空, 避开左侧尺寸链)
    O.push(poly([[planX + 0.6, planTop + 5.0], [planX + 3.0, planTop + 5.0], [planX + 1.8, planTop + 2.2]], { fill: '#8b0000' }));
    O.push(text({ x: planX + 4.2, y: planTop + 3.6, s: T.head,
      a: { size: FS.dim, weight: 'bold', anchor: 'start', baseline: 'center', fill: '#8b0000', bbox: true, bboxW: 1.4 } }));
    // 端点标记只保留方位信息(柜门端/车头端), 不再画装载方向箭头与顺序文字
    // 分段尺寸链 + 总长
    const planBayY = planBot - 4.0, planAllY = planBot - 9.0;
    dimChain(O, planX, bays(plan, CL), S, planBayY, FS.dim);
    dimH(O, planX, planX + planW, planAllY, T.long + ' ' + CL, FS.dim, planBayY);
    // 门端竖向尺寸链: 仅当货物紧靠柜门端时才有意义(货物块平移后门端为空,
    // 此时宽度分段由横断面①/② 各自的竖向尺寸链表达)
    if (blkMin <= 1e-6) {
      const frontItems = plan.filter(p => p.x <= 1e-6);
      bands(frontItems, 'y', 'w').forEach(b => dimV(O, planBot + b.a * S, planBot + b.b * S, planX - 4.2, String(f(b.b - b.a, 0)), FS.dim, null, true, true));
    }
    dimV(O, planBot, planTop, planX - 9.4, T.wide + ' ' + CW, FS.dim, planX - 4.2);
    O.push(text({ x: planX + planW / 2, y: planBot - 18.0, s: '俯视图  PLAN   1:' + scale,
      a: { size: FS.viewTitle, weight: 'bold', anchor: 'middle', baseline: 'bottom' } }));

    /* ================= 纵剖面图 ================= */
    const secTop = planBot - SEC_DIMS;
    const secH = CH * S, secBot = secTop - secH;
    O.push(rect({ x: planX, y: secBot, w: planW, h: secH, a: { stroke: '#000', sw: 1.1 } }));
    const grp = {};
    plan.forEach(p => { const k = f(p.x, 1) + '_' + f(p.l, 1); (grp[k] = grp[k] || []).push(p); });
    // 两遍绘制: 先画所有箱体轮廓, 再统一画标注, 避免后画的箱体盖住前面箱体的字
    const secPlaced = [];
    const secCands = [];
    const secBars = [];                       // 所有箱体的上下边线 {z, top, gi}
    const secVLines = [{ x: planX, gi: -1 }, { x: planX + planW, gi: -1 }]; // 箱体竖线 + 柜体轮廓
    Object.values(grp).forEach((items, gi) => {
      const gx = items[0].x, gl = items[0].l;
      const z0 = Math.min(...items.map(p => p.z));
      const h0 = Math.max(...items.map(p => p.z + p.h)) - z0;
      const X = planX + gx * S, Z = secBot + z0 * S, W = gl * S, H = h0 * S;
      hatchedBox(O, X, Z, W, H, hatchOf(items[0].pkg));
      if (items.length > 1) O.push(rect({ x: X, y: Z, w: W, h: H, a: { stroke: '#000', sw: 0.8 } }));
      secBars.push({ z: Z, top: Z + H, gi });
      secVLines.push({ x: X, gi }, { x: X + W, gi });
      const uids = items.map(p => p.pkg.uid + 1);
      const label = uids[0] + (uids.length > 1 ? '+' + uids.slice(1).join('+') : '');
      if (textW(label, FS.label) <= W - 1.0)
        secCands.push({ kind: 'label', cx: X + W / 2, cy: Z + H / 2, s: label, sz: FS.label, X, W, Z, H, own: gi, bold: true });
      if (items.length === 1 && W >= 24 && H >= 12) {
        const nm = ellipsize(items[0].pkg.name || '', W - 2.0, FS.name);
        if (nm) secCands.push({ kind: 'name', cx: X + W / 2, cy: Z + H / 2, s: nm, sz: FS.name, X, W, Z, H, own: gi, bold: false });
      }
    });
    /* 统一排标注:
       ① 不得越出本箱体(白描边也须留在箱体内)
       ② 不得与已排标注重叠 —— 按「字形 + 白描边光晕」实际占位判定(与 check_overlap.py 同口径)
       ③ 尽量不压箱体边线 —— 纵剖面里不同横向位置的箱体会投影重叠, 别的箱体的竖边线
          常正好落在本箱体中心, 故候选位加横向偏移; 边线碰撞按光晕外扩后计算,
          并跳过自身箱体的边线; 实在避不开时保件号(轻微压线优于丢件号)。 */
    const secHits = (x, y, w, sz, m) => secPlaced.some(q => {
      const hx = w / 2 + m + q.w / 2 + q.m;                  // 横向: 字形宽 + 两侧白描边
      const hy = mm(sz) * 0.36 + m + mm(q.sz) * 0.36 + q.m;  // 纵向: 字高 0.72em 折半 + 白描边
      return Math.abs(q.x - x) < hx && Math.abs(q.y - y) < hy;
    });
    const lineScore = (c, x, y, w, hh, m) => {
      let n = 0;
      const hw = w / 2 + m, hh2 = hh + m;                     // 白描边外扩后的实际占位
      for (const L of secVLines) {
        if (L.gi === c.own) continue;
        if (x - hw - 0.15 < L.x && x + hw + 0.15 > L.x) n++;
      }
      for (const b of secBars) {
        if (b.gi === c.own) continue;
        if (y - hh2 - 0.15 < b.z && y + hh2 + 0.15 > b.z) n++;
        if (y - hh2 - 0.15 < b.top && y + hh2 + 0.15 > b.top) n++;
      }
      return n;
    };
    secCands.forEach(c => {
      const hh = mm(c.sz) / 2;
      const w = textW(c.s, c.sz);
      const m = (c.bold ? 2.2 : 1.7) / 2;                     // 白描边外扩量
      const offsY = c.kind === 'label' ? [0, 3.0, -3.0, 6.0, -6.0, 9.0, -9.0]
                                      : [4.2, -4.2, 7.6, -7.6, 11.0, -11.0];
      const offsX = [0, 2.6, -2.6, 5.2, -5.2, 7.8, -7.8, 10.4, -10.4];
      const gather = (pad) => {
        const out = [];
        for (const oy of offsY) for (const ox of offsX) {
          const xx = c.cx + ox, yy = c.cy + oy;
          if (yy - hh - pad < c.Z || yy + hh + pad > c.Z + c.H) continue;
          if (xx - w / 2 - pad < c.X || xx + w / 2 + pad > c.X + c.W) continue;
          if (secHits(xx, yy, w, c.sz, m)) continue;
          out.push({ xx, yy, sc: lineScore(c, xx, yy, w, hh, m), ox: Math.abs(ox), oy: Math.abs(oy) });
        }
        return out;
      };
      let cands = gather(m + 0.15);                          // 首选: 白描边也留在箱体内
      if (!cands.length) cands = gather(0.3);                 // 兜底: 至少字形不出界
      // 实在无位 → 放弃该标注(纵剖面是投影, 放不下的件号由俯视图承担; 压字比缺号更糟)
      if (!cands.length) return;
      cands.sort((a, b) => (a.sc - b.sc) || (a.ox - b.ox) || (a.oy - b.oy));
      const p = cands[0];                                     // 不压线 > 横向居中 > 竖向居中
      secPlaced.push({ x: p.xx, y: p.yy, w, sz: c.sz, m });
      O.push(text({ x: p.xx, y: p.yy, s: c.s,
        a: { size: c.sz, weight: c.bold ? 'bold' : null,
             anchor: 'middle', baseline: 'center', bbox: true, bboxW: c.bold ? 2.2 : 1.7 } }));
    });
    // 顶部余量 (货物顶面 → 内高/限高), 画在断面右侧净空处
    const clear = CH - gzmax;
    if (clear > 0) {
      const czt = secBot + gzmax * S;
      if (secTop - czt >= 7) {                       // 纸面余量够画才标
        const cxp = planX + planW - 3.4;
        O.push(line({ x1: cxp, y1: czt, x2: cxp, y2: secTop, a: { sw: 0.45 } }));
        [czt, secTop].forEach(yy => O.push(line({ x1: cxp - 0.6, y1: yy, x2: cxp + 0.6, y2: yy, a: { sw: 0.7 } })));
        O.push(line({ x1: cxp, y1: secTop, x2: cxp, y2: secTop + 1.2, a: { sw: 0.3 } }));
        O.push(text({ x: cxp - 1.4, y: secTop + 1.4, s: '顶部余量 ' + f(clear, 0),
          a: { size: FS.dim, anchor: 'end', baseline: 'bottom', bbox: true, bboxW: 1.5 } }));
      }
    }
    O.push(poly([[planX - 3.4, secBot + secH * 0.5 - 1.2], [planX - 0.8, secBot + secH * 0.5 - 2.4], [planX - 0.8, secBot + secH * 0.5]], { fill: '#8b0000' }));
    // 尺寸链离箱底留 6.5mm: 件号的白描边(2.2mm)会探出箱体下沿, 贴太近会压住尺寸数字
    const secBayY = secBot - 6.5, secAllY = secBot - 11.5;
    dimChain(O, planX, bays(plan, CL), S, secBayY, FS.dim);
    dimH(O, planX, planX + planW, secAllY, T.long + ' ' + CL, FS.dim, secBayY);
    dimV(O, secBot, secTop, planX - 9.4, T.high + ' ' + CH, FS.dim);
    O.push(text({ x: planX + planW / 2, y: secBot - 18.0, s: '纵剖面图  LONGITUDINAL SECTION   1:' + scale,
      a: { size: FS.viewTitle, weight: 'bold', anchor: 'middle', baseline: 'bottom' } }));

    /* ================= 横断面图 x2 ================= */
    const secW = CW * S;
    const xs = L.frameR - secW - 1.2;              // 右对齐(与图框留 1.2mm 间隙)
    function crossSection(xsec, oy3, title) {
      const items = plan.filter(p => p.x - 1e-6 <= xsec && xsec <= p.x + p.l + 1e-6);
      const bot = oy3 - secH;
      O.push(rect({ x: xs, y: bot, w: secW, h: secH, a: { stroke: '#000', sw: 1.1 } }));
      // 高度标注占用记录(现由统一的 lblBoxes 承担二维判定)
      // 件号占用记录: 相邻窄件各画各的号会互相压字(实测「箱100」x「箱103」),
      // 故逐个记录已画件号的横向占位, 后面的号与之重叠时降字号, 仍放不下就向上引出。
      const xLabels = [];
      // 引出标注的横向占位 (引到件顶之上的那一排)
      const outLabels = [];
      // 件号与高度标注共用一套二维占位表(与 check_overlap.py 同口径), 保证两者永不相压
      const lblBoxes = [];                                // 已占文字块 {x0,x1,y0,y1}(已含白描边外扩)
      const pushBox = (cx, cy, w, h, halo) => lblBoxes.push({
        x0: cx - w / 2 - halo / 2, x1: cx + w / 2 + halo / 2,
        y0: cy - h / 2 - halo / 2, y1: cy + h / 2 + halo / 2 });
      const boxHit = b => lblBoxes.some(q =>
        b.x1 > q.x0 && q.x1 > b.x0 && b.y1 > q.y0 && q.y1 > b.y0);
      /* ---------- 第一遍: 件号 ---------- */
      items.forEach(p => {
        const X = xs + p.y * S, Z = bot + p.z * S, W = p.w * S, H = p.h * S;
        hatchedBox(O, X, Z, W, H, hatchOf(p.pkg));
        const lb = String(p.pkg.uid + 1);
        let drawn = false;
        // 件号字号: 优先 9pt, 拥挤时降到 8 / 7pt(工程下限)
        for (const sz of [FS.label, 8, 7]) {
          const lw = textW(lb, sz);
          if (lw > W - 1.0) continue;
          const cx0 = X + W / 2;
          // 与已画件号横向重叠 → 换字号(字宽更小才可能不撞)
          // 判定须计入白描边光晕(2.2mm): 两个号各带 1.1mm 外扩, 故中心距阈值加 2.2
          if (xLabels.some(q => Math.abs(q.cx - cx0) < (q.lw + lw) / 2 + 2.2)) continue;
          O.push(text({ x: cx0, y: Z + H / 2, s: lb,
            a: { size: sz, weight: 'bold', anchor: 'middle', baseline: 'center', bbox: true, bboxW: 2.2 } }));
          xLabels.push({ cx: cx0, lw });
          pushBox(cx0, Z + H / 2, lw, mm(sz) * 0.72, 2.2);
          drawn = true;
          break;
        }
        if (!drawn) {
          // 件内放不下(窄件)或与邻件号相撞 → 向上引出到件顶之外, 用引线指明归属。
          // 断面图的件顶上方通常有净空; 引出位横向也要与已引出的号错开。
          for (const sz of [FS.label, 8, 7]) {
            const lw = textW(lb, sz);
            const cx0 = X + W / 2;
            if (outLabels.some(q => Math.abs(q.cx - cx0) < (q.lw + lw) / 2 + 1.8)) continue;
            // 引出目标: 本件顶面之上 2.6 mm, 但不得越出断面图上边界
            const oy = Z + H + 2.6;
            if (oy > oy3 - 2.0) continue;
            O.push(circle({ x: X + W / 2, y: Z + H, r: 0.55, a: { fill: '#000', stroke: 'none' } }));
            O.push(line({ x1: X + W / 2, y1: Z + H, x2: X + W / 2, y2: oy, a: { stroke: '#000', sw: 0.35 } }));
            O.push(text({ x: X + W / 2, y: oy, s: lb,
              a: { size: sz, weight: 'bold', anchor: 'middle', baseline: 'center', bbox: true, bboxW: 1.8 } }));
            outLabels.push({ cx: X + W / 2, lw });
            pushBox(X + W / 2, oy, lw, mm(sz) * 0.72, 1.8);
            drawn = true;
            break;
          }
        }
      });
      /* ---------- 第二遍: 高度标注 ----------
         件号优先: 高度标注若与件号(含向上引出的件号)相碰, 先上移一档, 仍放不下就不标。 */
      items.forEach(p => {
        const X = xs + p.y * S, Z = bot + p.z * S, W = p.w * S, H = p.h * S;
        const hl = 'h=' + f(p.h, 0);
        // 只有"该摞最上方"的件才标高度, 否则下层件的高度标注会顶到上层件的件号上
        const covered = items.some(q => q !== p &&
          q.y < p.y + p.w - 0.001 && p.y < q.y + q.w - 0.001 &&
          Math.abs(q.z - (p.z + p.h)) < 0.001);
        // 标注必须完整落在本件宽度内
        const hwid = textW(hl, FS.name);
        if (covered || hwid > W - 0.6) return;
        const cx = X + W / 2, hh = mm(FS.name) * 0.72;
        for (const dy of [1.4, 4.2]) {
          const lineY = Z + H + dy;
          // 不得压到断面图标题(标题基线在 oy3-4.6)
          if (lineY + 1.2 > oy3 - 6.0) break;
          const ty = lineY + 1.2;                         // 文字基线(above=true → 基线在字底)
          const b = { x0: cx - hwid / 2 - 0.75, x1: cx + hwid / 2 + 0.75,
                      y0: ty - hh - 0.75, y1: ty + 0.75 };
          if (boxHit(b)) continue;
          dimH(O, X, X + W, lineY, hl, FS.name, null, true);
          pushBox(cx, ty - hh / 2, hwid, hh, 1.5);
          break;
        }
      });
      O.push(text({ x: xs + secW / 2, y: oy3 - 4.6, s: title,
        a: { size: FS.secTitle, weight: 'bold', anchor: 'middle', baseline: 'bottom', bbox: true, bboxW: 1.8 } }));
      bands(items, 'y', 'w').forEach(b => dimV(O, bot + b.a * S, bot + b.b * S, xs - 4.2, String(f(b.b - b.a, 0)), FS.dim, null, true, true));
      dimV(O, bot, oy3, xs - 9.4, T.wide + ' ' + CW, FS.dim, xs - 4.2);
      dimH(O, xs, xs + secW, bot - 6.5, T.wide + ' ' + CW, FS.dim);
    }
    // 断面① 取货物块首断面 (货物块整体平移后柜门端可能无货, 断面须落在有货处)
    const doorX = blkMin;
    // 断面② 取最密断面, 但必须与断面① 内容不同 —— 否则两张图画的是同一断面
    const uidsAt = x => plan.filter(p => p.x - 1e-6 <= x && x <= p.x + p.l + 1e-6)
      .map(p => p.pkg.uid).sort((a, b) => a - b).join(',');
    const uids1 = uidsAt(doorX);
    let bestx = doorX, bestw = -1;
    bays(plan, CL).forEach(b => {
      const wsum = b.items.reduce((s, p) => s + p.w, 0);   // 该断面被货物占用的宽度
      if (wsum > bestw + 1e-6) { bestw = wsum; bestx = (b.a + b.b) / 2; }
    });
    // 最密断面若与①同内容(首段就是最密段), 改取次密断面; 全都一样就退回首断面
    if (uidsAt(bestx) === uids1) {
      let alt = -Infinity, altx = doorX;
      bays(plan, CL).forEach(b => {
        const mid = (b.a + b.b) / 2;
        if (uidsAt(mid) === uids1) return;                  // 内容与①相同, 跳过
        const wsum = b.items.reduce((s, p) => s + p.w, 0);
        if (wsum > alt) { alt = wsum; altx = mid; }
      });
      if (alt > -Infinity) bestx = altx;
    }
    const cs1Top = L.viewTop;
    const cs1Title = '横断面图 ①  货物块首断面 x=' + f(doorX, 0);
    crossSection(doorX, cs1Top, cs1Title);
    const cs2Top = cs1Top - secH - 17.0;
    if (Math.abs(bestx - doorX) > 1) crossSection(bestx, cs2Top, '横断面图 ②  最密断面 x=' + f(bestx, 0));

    /* ================= 图例 ================= */
    const legendItems = [['hIron', '铁托'], ['hWood', '木箱'], ['hFrame', '铁架']];
    const stripX = planX + planW + 4;              // 视图右侧空档
    const stripW = (xs - 9.4) - stripX;
    if (stripW >= 24) {
      // 纵向图例 (放在右侧空档)
      const lx = stripX + 1.0, ly = cs1Top - 30;
      O.push(text({ x: lx, y: ly, s: '图  例', a: { size: FS.noteTitle, weight: 'bold', baseline: 'bottom' } }));
      let lyy = ly - 6.8;
      const legendText = (yy, nm) =>
        O.push(text({ x: lx + 6.2, y: yy - 2.0, s: nm, a: { size: FS.legend, baseline: 'center' } }));
      // 包装剖面线
      legendItems.forEach(([h, nm]) => {
        O.push(rect({ x: lx, y: lyy - 4.4, w: 4.8, h: 4.8, a: { fill: '#efefef', stroke: '#000', sw: 0.55 } }));
        O.push(rect({ x: lx, y: lyy - 4.4, w: 4.8, h: 4.8, a: { fill: `url(#${h})`, stroke: 'none' } }));
        legendText(lyy, nm);
        lyy -= 6.4;
      });
      // 虚线框 = 叠放件
      O.push(rect({ x: lx, y: lyy - 4.4, w: 4.8, h: 4.8, a: { fill: '#efefef', stroke: '#000', sw: 0.55, ls: '1 0.8' } }));
      legendText(lyy, '虚线框=叠放件');
      lyy -= 6.4;
      // 十字圆 = 合成重心
      O.push(circle({ x: lx + 2.4, y: lyy - 2.0, r: 2.1, a: { fill: '#fff', stroke: '#8b0000', sw: 0.6 } }));
      O.push(line({ x1: lx + 0.9, y1: lyy - 2.0, x2: lx + 3.9, y2: lyy - 2.0, a: { stroke: '#8b0000', sw: 0.5 } }));
      O.push(line({ x1: lx + 2.4, y1: lyy - 3.5, x2: lx + 2.4, y2: lyy - 0.5, a: { stroke: '#8b0000', sw: 0.5 } }));
      legendText(lyy, '十字=合成重心');
      lyy -= 6.0;
      // 实心圆点 = 引出件号的归属位置 (箱体过窄放不下号时用引出线引出)
      O.push(circle({ x: lx + 2.4, y: lyy - 2.0, r: 0.7, a: { fill: '#000', stroke: 'none' } }));
      O.push(line({ x1: lx + 2.4, y1: lyy - 2.0, x2: lx + 5.0, y2: lyy - 4.2, a: { stroke: '#000', sw: 0.4 } }));
      legendText(lyy, '圆点=引出件号归属位');
      lyy -= 6.0;
      O.push(line({ x1: lx, y1: lyy, x2: lx + stripW - 2.0, y2: lyy, a: { sw: 0.35 } }));
      lyy -= 5.0;
      // 方案指标
      [
        `叠放 ${stackN} 件`,
        `长度利用 ${f(utilL, 1)}%`,
        `体积利用 ${f(utilV, 1)}%`,
        `重量利用 ${f(utilW, 1)}%`,
        `横向偏心 ${f(cogY - CW / 2, 0)} mm`,
        `纵向偏心 ${f(cogXOff, 0)} mm ${cogXOk ? '✓' : '✗'}`
      ].forEach(s => {
        O.push(text({ x: lx, y: lyy - 1.4, s, a: { size: FS.legend, baseline: 'center', fill: '#333' } }));
        lyy -= 5.6;
      });
    } else {
      // 横向图例: 放在断面②下方、说明标题之上的空档, 不得压住说明栏
      const lx = xs - 9.4, lw = L.frameR - lx;
      const ly = Math.max(L.noteTitleY + 2.5, cs2Top - secH - 17.0 - 20.0);
      O.push(rect({ x: lx, y: ly, w: lw, h: 16.0, a: { stroke: '#000', sw: 0.7 } }));
      O.push(text({ x: lx + 1.8, y: ly + 13.4, s: '图例', a: { size: FS.noteTitle, weight: 'bold', baseline: 'center' } }));
      let cx = lx + 10.5;
      legendItems.forEach(([h, nm]) => {
        O.push(rect({ x: cx, y: ly + 10.0, w: 4.6, h: 5.0, a: { fill: '#efefef', stroke: '#000', sw: 0.55 } }));
        O.push(rect({ x: cx, y: ly + 10.0, w: 4.6, h: 5.0, a: { fill: `url(#${h})`, stroke: 'none' } }));
        O.push(text({ x: cx + 5.8, y: ly + 12.5, s: nm, a: { size: FS.legend, baseline: 'center' } }));
        cx += 13.0;
      });
      O.push(rect({ x: lx + 10.5, y: ly + 3.0, w: 4.6, h: 5.0, a: { fill: '#efefef', stroke: '#000', sw: 0.55, ls: '1 0.8' } }));
      O.push(text({ x: lx + 16.3, y: ly + 5.5, s: '虚线框 = 叠放件', a: { size: FS.legend, baseline: 'center' } }));
    }

    /* ================= 装柜明细表 ================= */
    const COLS = [
      { k: 'no', t: '件号', w: 12 },
      { k: 'name', t: '品名 / 内容物', w: 66 },
      { k: 'pack', t: '包装', w: 12 },
      { k: 'size', t: '长×宽×高 (mm)', w: 38 },
      { k: 'pos', t: '起点 x/y/z (mm)', w: 38 },
      { k: 'gross', t: '毛重 kg', w: 16 },
      { k: 'vol', t: '体积 m³', w: 14 }
    ];
    // 窄表(拆两块并排): 列宽按「占位文本实测宽度」倒推, 保证「起点 x/y/z」不被截断
    // 件号列必须放得下最长件号(如「132」= 3 字符 ≈ 8.7 mm @7.5pt) ——
    //   件号截断后既认不出是哪件, 又会溢出压到相邻品名列上(实测压字就是这么来的)。
    const NARROW = [
      { k: 'no', t: '件号', w: 12 },
      { k: 'name', t: '品名 / 内容物', w: 32 },
      { k: 'size', t: '长×宽×高 (mm)', w: 25 },
      { k: 'pos', t: '起点 x/y/z', w: 29 }
    ];
    // 明细表按件号排列 —— 不再标注任何装载顺序
    const rowsAll = plan.slice().sort((a, b) => a.pkg.uid - b.pkg.uid).map(p => ({
      no: String(p.pkg.uid + 1),
      name: p.pkg.name + (p.rot ? ' (长宽旋转)' : ''), pack: packCn(p.pkg),
      size: `${f(p.l, 0)}×${f(p.w, 0)}×${f(p.h, 0)}`,
      pos: `${f(p.x, 0)} / ${f(p.y, 0)} / ${f(p.z, 0)}`,
      gross: f(p.pkg.gross, 0), vol: f(p.pkg.cbm, 2)
    }));
    // 合计行: 品名列放"件数 (叠放)"会顶到相邻列(实测「43 件 (叠放 0 件)」压「占用 …」),
    // 改成短标签「共 43 件」, 叠放数在标题栏与图例里已有, 这里不重复。
    const totalRow = {
      no: '合计', name: `共 ${plan.length} 件`, pack: '',
      size: `${T.occShort} ${f(used, 0)} / ${CL}`, pos: '', gross: f(gross, 0), vol: f(cbm, 2)
    };

    const tblX = L.tableX, tblTop = L.tableTop, tblBot = L.tableBot;
    const availH = tblTop - tblBot;
    const availW = 250 - tblX;                      // 左侧表格区宽度 (说明区从 x=258 起)
    O.push(text({ x: tblX, y: L.tblTitleY, s: `${meta.tag} ${T.tbl}`,
      a: { size: FS.noteTitle, weight: 'bold', baseline: 'bottom' } }));

    // 计算块数与行高
    // 明细表必须完整落在表格区(tblTop..tblBot)内, 绝不允许压出图框 —— 故按块数逐级尝试:
    //   1 块 → 2 块并排 → 3 块并排; 行高下限 3.2 mm (7 pt 字高 2.47 + 上下留白)
    const headH = 7.0;
    const total = rowsAll.length + 1;
    const MIN_ROW_H = 3.2;
    // 并排窄表在每块下方标"(续)"提示表格向右续排, 这行标记必须有独立空间:
    //   标记字高约 2.47 mm, 若紧贴表格底边(只留 1.4 mm), 字形会跨过底边线压住最后一行。
    //   故多块时从可用高度里预留 CONT_H, 表格底边抬高, 标记落在预留带内。
    const CONT_H = 3.2;
    let rowH, fsTbl = FS.tbl, cols = COLS, blocks = 1;
    const fits = (rh, n) => headH + rh * n <= availH;
    if (fits(5.8, total)) {
      rowH = Math.min(9.0, (availH - headH) / total);   // 行高自适应, 填满可用高度更好读
    } else if (fits(4.8, total)) {
      rowH = 4.8; fsTbl = FS.tblMin;
    } else {
      // 单块放不下 → 拆成并排窄表, 块数按需增加
      blocks = 2; cols = NARROW;
      const usable = availH - CONT_H;                   // 扣除"(续)"标记带
      let per = Math.ceil(total / 2);
      rowH = Math.max(MIN_ROW_H, Math.min(9.0, (usable - headH) / per));
      if (headH + rowH * per > usable + 1e-6) {
        blocks = 3;
        per = Math.ceil(total / 3);
        rowH = Math.max(MIN_ROW_H, Math.min(9.0, (usable - headH) / per));
      }
      if (rowH < 5.2) fsTbl = FS.tblMin;
    }
    // 极端件数(单柜上百件): 即便 3 块也放不下 —— 只列放得下的行, 末行注明剩余件数,
    // 保证表格绝不越出图框, 也不静默丢数据。
    let shownAll = true;
    {
      const per = Math.ceil(total / blocks);
      const usable = blocks >= 2 ? availH - CONT_H : availH;
      const maxRows = Math.max(1, Math.floor((usable - headH) / rowH + 1e-6));
      if (per > maxRows) {
        shownAll = false;
        rowsAll.length = Math.max(0, maxRows * blocks - 1);   // 留一行给"其余 N 件"
      }
    }
    const perBlock = Math.ceil(total / blocks);
    if (blocks >= 2) {
      const bw = (availW - 6 * (blocks - 1)) / blocks;
      const sum = cols.reduce((s, c) => s + c.w, 0);
      const k = bw / sum;
      cols = cols.map(c => Object.assign({}, c, { w: f(c.w * k, 1) }));
      // 窄表里「占柜长/占车厢长 8000 / 12032」放不下 → 换成短标签, 数值不丢
      totalRow.size = `占用 ${f(used, 0)}/${CL}`;
    }
    const blkW = blocks === 1 ? cols.reduce((s, c) => s + c.w, 0)
                              : (availW - 6 * (blocks - 1)) / blocks;

    for (let b = 0; b < blocks; b++) {
      const bx0 = tblX + b * (blkW + 6);
      const chunk = rowsAll.slice(b * perBlock, (b + 1) * perBlock);
      const withTotal = (b === blocks - 1) ? chunk.concat([Object.assign({ __tot: true }, totalRow)]) : chunk;
      const xs2 = []; let cx = bx0;
      cols.forEach(c => { xs2.push(cx); cx += c.w; });
      // 表头
      O.push(rect({ x: bx0, y: tblTop - headH, w: blkW, h: headH, a: { fill: '#d9d9d9', stroke: '#000', sw: 0.7 } }));
      cols.forEach((c, i) => O.push(text({ x: xs2[i] + 1.1, y: tblTop - headH / 2, s: c.t.replace('\n', ' '),
        a: { size: fsTbl, weight: 'bold', baseline: 'center' } })));
      let y = tblTop - headH;
      withTotal.forEach((row, ri) => {
        // 只有真正的合计行才加粗+灰底; 拆成两块时, 左块末行是普通数据行
        const isTot = row.__tot === true;
        if (isTot) O.push(rect({ x: bx0, y: y - rowH, w: blkW, h: rowH, a: { fill: '#ececec', stroke: '#000', sw: 0.7 } }));
        O.push(line({ x1: bx0, y1: y, x2: bx0 + blkW, y2: y, a: { sw: 0.3 } }));
        cols.forEach((c, i) => {
          const val = String(row[c.k] == null ? '' : row[c.k]);
          const maxW = c.w - 2.4;
          // 截断口径:
          //   品名/尺寸/坐标 → 截断(内容长, 截了不影响识别的核心信息)
          //   箱号/毛重/体积 → 不截断(截了就认不出是哪件/多重, 等于信息丢失);
          //     放不下说明列宽配错了, 由上方列宽表保证。
          const txt = (c.k === 'name' || c.k === 'size' || c.k === 'pos')
            ? ellipsize(val, maxW, fsTbl) : val;
          // 任何一列都不得越过本列右边界压到相邻列 —— 兜底: 超出则截断并加省略号
          const safe = (c.k === 'name' || c.k === 'size' || c.k === 'pos')
            ? txt : ellipsize(txt, maxW, fsTbl);
          O.push(text({ x: xs2[i] + 1.1, y: y - rowH / 2, s: safe,
            a: { size: fsTbl, weight: isTot ? 'bold' : null, baseline: 'center' } }));
        });
        y -= rowH;
      });
      O.push(rect({ x: bx0, y: y, w: blkW, h: tblTop - y, a: { stroke: '#000', sw: 0.7 } }));
      xs2.slice(1).forEach(xx => O.push(line({ x1: xx, y1: y, x2: xx, y2: tblTop, a: { sw: 0.3 } })));
      // "(续)"标记落在预留带内(表格底边下方 CONT_H 带):
      //   基线要压在底边线之下 2.9 mm 以上, 字形(高约 2.47 mm)才不会跨过底边线压住末行。
      if (b < blocks - 1) O.push(text({ x: bx0, y: y - 3.0, s: '(续)', a: { size: FS.tblMin, baseline: 'bottom', fill: '#666' } }));
    }
    // 明细表未列全时明确注明剩余件数 —— 不静默丢数据
    // 放在表格标题行右侧(标题行是空的), 不与"(续)"标记带相撞
    // 注意: 本图上并没有附页, 不能写"见附页"(空头承诺)。实际位置是应用打印选项里的
    // 「明细表页」——那一份是全量的, 每柜一页、件多自动分页。
    if (!shownAll) {
      const rest = plan.length - rowsAll.length;
      O.push(text({ x: tblX + availW, y: L.tblTitleY, s: `本图明细表未列全，余 ${rest} 件见「明细表页」`,
        a: { size: FS.tblMin, baseline: 'bottom', anchor: 'end', fill: '#666' } }));
    }

    /* ================= 说明 ================= */
    // 只写图面别处没有的事实: 尺寸/载重在标题栏没有 → 写; 毛重/堆高/叠放/占长/端部空档
    // 已在标题栏末行 → 不重复; 剖面线与虚线框在图例里 → 不重复; 顶部余量直接标在纵剖面上 → 不重复。
    const shortName = meta.vehShort || (meta.containerName || C.name || '40HQ');
    const notes = [
      `1. ${shortName} 长×宽×高 ${CL}×${CW}×${CH} mm，载重 ${C.payload} kg；${T.gross} ${f(gross, 0)} kg。`,
      `2. 纵向合成重心偏中线 ${f(cogXOff, 0)} mm（容差 ±${f(cogBand, 0)} mm，${cogXOk ? '合格' : '超差'}）；横向偏心 ${f(cogY - CW / 2, 0)} mm。`,
      '3. 图上件号即明细表件号；长/宽可水平互换（高度不变）。',
      '4. ' + T.tip,
      '5. 本图为几何方案，不含绑扎强度、轴荷分配与重心稳定性验算，装车前须另行核算并按规定绑扎。'
    ];
    // 单柜件数超过图面可读上限时, 图上只标得出位置, 认不出号 —— 说明栏要讲清这件事。
    // 上限取 60 件/柜: 再密件号(哪怕引出标注)就已经糊成一片, 超出图面呈现能力。
    if (plan.length > LABEL_READABLE_MAX) {
      notes.splice(3, 0,
        `本柜 ${plan.length} 件，超过图面可读上限 ${LABEL_READABLE_MAX} 件；件号仅供定位，以明细表件号为准。`);
    }
    // 窄件件号放不下时用引出线引出(引线端有实心圆点标出归属箱体)。
    // 少量件号实在无位可排时会压在**本件**边线上(白底可读), 这里说明一下, 免得被当成压线错误。
    if (unlabeled.length) {      notes.splice(3, 0, `件号 ${unlabeled.map(u => u.label).join('、')} 因箱体过窄压在件框上；引出线端圆点为该件号归属位置。`);
    }
    // 极端密集工况下个别件号与邻号局部叠压(已取冲突面积最小的位置), 说明一下免得被当成漏标。
    if (clashLabels.length) {
      notes.splice(3, 0, `箱体密集, 件号 ${clashLabels.slice(0, 12).join('、')}${clashLabels.length > 12 ? ' 等 ' + clashLabels.length + ' 件' : ''} 与邻号局部叠压, 详见明细表件号。`);
    }
    // 条目编号统一在最后重排 —— 增删条目后不会出现两个「4.」
    notes.forEach((n, i) => { notes[i] = `${i + 1}. ${n.replace(/^\d+\.\s*/, '')}`; });
    O.push(text({ x: L.noteX, y: L.noteTitleY, s: '说  明', a: { size: FS.noteTitle, weight: 'bold', baseline: 'bottom' } }));
    const noteW = L.frameR - L.noteX - 2;
    const NOTE_LH = 1.45;
    const noteTopY = L.noteTop - 3.8;                 // 首行顶
    const noteSpace = noteTopY - (L.noteBot + 1.2);   // 末行底留余量
    let noteFs = FS.note, noteLines = [];
    for (const cand of [FS.note, 8, 7.5, 7]) {
      noteFs = cand;
      noteLines = notes.flatMap(n => wrapText(n, noteW, noteFs));
      if (noteLines.length * mm(noteFs) * NOTE_LH <= noteSpace) break;
    }
    const maxLines = Math.max(1, Math.floor(noteSpace / (mm(noteFs) * NOTE_LH)));
    if (noteLines.length > maxLines) {
      // 放不下时不能静默丢行 —— 尤其不能先吃掉最后那条安全声明。
      // 做法: 首条与末条(声明)必须保留, 中间几条按余量取舍, 末尾标注「(部分说明已略)」。
      const per = notes.map(n => wrapText(n, noteW, noteFs));
      const first = per[0].slice();
      const last = per[per.length - 1].slice();
      const out = first.slice();
      const room = Math.max(0, maxLines - out.length - last.length - 1);   // 留 1 行给「(部分说明已略)」
      let used = 0;
      for (let i = 1; i < per.length - 1; i++) {
        if (used + per[i].length > room) break;
        out.push(...per[i]);
        used += per[i].length;
      }
      noteLines = out.concat(last, ['(部分说明已略)']);
    }
    O.push(text({ x: L.noteX, y: noteTopY, s: noteLines.join('\n'),
      a: { size: noteFs, baseline: 'top', lineHeight: NOTE_LH } }));

    /* ================= 标题栏 ================= */
    const tbx = L.tbX, tby = L.tbY, tbw = L.tbW, tbh = L.tbH;
    const COLX = [258, 296, 338, 374, 410];
    // 行(自下而上): 实测值行 / 单位行 / 图号行 / 比例行 / 图名行
    const ROWS = [tby, tby + 9, tby + 18, tby + 27, tby + 36, tby + 46];
    O.push(rect({ x: tbx, y: tby, w: tbw, h: tbh, a: { stroke: '#000', sw: 0.9 } }));
    ROWS.slice(1, -1).forEach(yy => O.push(line({ x1: tbx, y1: yy, x2: tbx + tbw, y2: yy, a: { sw: 0.4 } })));
    // 竖线只画到图名行(自下往上第 4 行), 图名行整行贯通
    COLX.slice(1, -1).forEach(vx => O.push(line({ x1: vx, y1: ROWS[1], x2: vx, y2: ROWS[4], a: { sw: 0.4 } })));
    // 图名 (最上一行, 整行贯通) + 页码
    const pageTxt = meta.sheetTotal
      ? `第 ${meta.sheetIndex || 1} 页 / 共 ${meta.sheetTotal} 页` : '';
    const titleTxt = ellipsize(`${meta.project || ''}  ${meta.tag} ${meta.vehTitle || '装载图'}`,
      tbw - 4 - (pageTxt ? textW(pageTxt, FS.tbKey) + 5 : 0), FS.tbName);
    O.push(text({ x: tbx + 1.8, y: tby + 41.0, s: titleTxt,
      a: { size: FS.tbName, weight: 'bold', baseline: 'center' } }));
    if (pageTxt) O.push(text({ x: tbx + tbw - 1.8, y: tby + 41.0, s: pageTxt,
      a: { size: FS.tbKey, anchor: 'end', baseline: 'center' } }));
    const tbRows = [
      [[0, '比  例', '1:' + scale], [1, '日  期', meta.date || ''], [2, '编  制', ''], [3, '货  号', meta.projectNo || '']],
      [[0, '图  号', meta.drawingNo || ''], [1, '审  核', ''], [2, '体  积', f(cbm, 2) + ' m³'], [3, T.id.replace('号', ' 号'), meta.tag]],
      [[0, '单  位', 'mm'], [1, '货  重', f(gross, 0) + ' kg'], [2, '件  数', plan.length + ' 件'], [3, '毛重/限', f(utilW, 1) + '%']]
    ];
    tbRows.forEach((cells, ri) => cells.forEach(([ci, k, v]) => {
      const left = COLX[ci];
      const yy = tby + 31.5 - ri * 9;
      O.push(text({ x: left + 1.6, y: yy, s: k, a: { size: FS.tbKey, baseline: 'center' } }));
      // 字段值按列宽截断 —— 长货号/长日期不得压出图框
      if (v) O.push(text({ x: left + 19.5, y: yy, s: ellipsize(String(v), COLX[ci + 1] - left - 20.7, FS.tbVal),
        a: { size: FS.tbVal, baseline: 'center' } }));
    }));
    // 末行: 关键实测值 (加粗, 与字段名同行) —— 占用长度用货物块跨度, 尾端预留单列
    // 说明栏已精简, 原第 2/3 条的实测值全部集中在这里, 不重复写两遍
    const lastCells = [
      [T.occ, f(used, 0) + '/' + CL],
      [T.tail, f(tailGap, 0) + ' mm'],
      ['叠  放', stackN === 0 ? '无(平铺)' : stackN + ' 件'],
      ['木箱堆高', woodMax > 0 ? f(woodMax, 0) + '/' + (cons.woodStackMax || 2500) : '无叠放']
    ];
    lastCells.forEach(([k, v], i) => {
      const left = COLX[i];
      O.push(text({ x: left + 1.6, y: tby + 4.8, s: k, a: { size: FS.tbKey, baseline: 'center' } }));
      O.push(text({ x: left + 19.5, y: tby + 4.8, s: ellipsize(String(v), COLX[i + 1] - left - 20.7, FS.tbValBig),
        a: { size: FS.tbValBig, weight: 'bold', baseline: 'center' } }));
    });

    /* ================= 图名 ================= */
    O.push(text({ x: 30, y: 281, s: ellipsize(`${meta.project || ''}   ${meta.tag}  ${meta.vehTitle || '装载图'}`, 350, FS.drawTitle),
      a: { size: FS.drawTitle, weight: 'bold', baseline: 'bottom' } }));
    O.push(text({ x: 30, y: 274.5, s: meta.vehSub || 'LOADING / STOWAGE PLAN',
      a: { size: FS.sub, baseline: 'bottom', fill: '#333' } }));
    O.push(text({ x: 405, y: 281, s: '比例 1:' + scale, a: { size: FS.secTitle + 1, weight: 'bold', anchor: 'end', baseline: 'bottom' } }));
    O.push(text({ x: 405, y: 274.5, s: '尺寸单位: mm    质量单位: kg', a: { size: FS.legend, anchor: 'end', baseline: 'bottom', fill: '#333' } }));

    /* ================= 组合 ================= */
    const defs = `<defs>
  <pattern id="hIron" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <line x1="0" y1="0" x2="0" y2="1.6" stroke="#000" stroke-width="0.35"/></pattern>
  <pattern id="hWood" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
    <line x1="0" y1="0" x2="0" y2="1.6" stroke="#000" stroke-width="0.35"/></pattern>
  <pattern id="hFrame" width="1.8" height="1.8" patternUnits="userSpaceOnUse">
    <path d="M0,0 L1.8,1.8 M1.8,0 L0,1.8" stroke="#000" stroke-width="0.3"/></pattern>
  <marker id="arrowBlue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
    <path d="M0,0 L10,5 L0,10 z" fill="#2c3e50"/></marker>
</defs>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${PW}mm" height="${PH}mm" viewBox="0 0 ${PW} ${PH}">
${defs}
${O.join('\n')}
</svg>`;
  }

  /* ===================== 装柜明细表页 (随纸张尺寸自适应) ===================== */
  const TCOLS = [
    { t: '序号', w: 8, k: 'no' },
    { t: '件号', w: 10, k: 'uid' },
    { t: '品名', w: 34, k: 'name' },
    { t: '规格', w: 20, k: 'spec' },
    { t: '包装', w: 10, k: 'pack' },
    { t: '长×宽×高 mm', w: 30, k: 'dim' },
    { t: '起点X', w: 14, k: 'x' },
    { t: '起点Y', w: 12, k: 'y' },
    { t: '起点Z', w: 10, k: 'z' },
    { t: '毛重 kg', w: 12, k: 'gross' },
    { t: '体积 m³', w: 12, k: 'cbm' },
    { t: '摆放', w: 14, k: 'mode' }
  ];
  const TCOL_SUM = TCOLS.reduce((s, c) => s + c.w, 0);   // 186

  /** 表格页文字 (y 向下为正, 与 SVG 一致) */
  function t2(x, y, s, sizePt, opt) {
    const o = opt || {};
    const size = f(mm(sizePt), 2);
    const anchor = o.anchor === 'middle' ? 'middle' : (o.anchor === 'end' ? 'end' : 'start');
    return `<text x="${fx(x)}" y="${fx(y)}" font-family="${FONT}" font-size="${size}" fill="${o.fill || '#000'}"` +
      ` text-anchor="${anchor}" dominant-baseline="central"` +
      `${o.weight ? ` font-weight="${o.weight}"` : ''}>${esc(s)}</text>`;
  }
  function line2(x1, y1, x2, y2, sw) {
    return `<line x1="${fx(x1)}" y1="${fx(y1)}" x2="${fx(x2)}" y2="${fx(y2)}" stroke="#000" stroke-width="${sw || 0.35}"/>`;
  }
  function rect2(x, y, w, h, sw, fill) {
    return `<rect x="${fx(x)}" y="${fx(y)}" width="${fx(w)}" height="${fx(h)}" fill="${fill || 'none'}"` +
      `${sw ? ` stroke="#000" stroke-width="${sw}"` : ''}/>`;
  }

  const TROW = 5.4;                                    // 明细表行高 (mm)
  /**
   * 装柜明细表: 每柜一份, 超过一页自动分页, 表头重复
   * rows: [{no,uid,name,spec,pack,dim,x,y,z,gross,cbm,mode}]
   * opt.size: {w, h} 页面尺寸 (mm), 默认 A4 纵向 210×297
   */
  /** 每页可放多少行明细 (表头 + 页脚预留) —— 分页与页码都以此为准, 只有一个来源 */
  function tableRowsPerPage(size) {
    const TH = (size && size.h) || 297;
    return Math.max(8, Math.floor((TH - 46 - 30) / TROW));
  }

  function drawTableSheets(opt) {
    const rows = opt.rows || [];
    const meta = opt.meta || {};
    const TW = (opt.size && opt.size.w) || 210;
    const TH = (opt.size && opt.size.h) || 297;
    const TM = 12;                                   // 页边距
    const TW_TOTAL = TCOL_SUM;
    // 页面窄于 A4 纵向时按比例收窄列宽 (A4 横向/纵向都够宽, A3 更宽)
    const scaleW = Math.min(1, (TW - 2 * TM) / TW_TOTAL);
    const colX = []; let acc = TM;
    TCOLS.forEach(c => { const w = c.w * scaleW; colX.push(acc); acc += w; });
    const TW_TOTAL2 = acc - TM;
    const perPage = tableRowsPerPage({ w: TW, h: TH });
    const total = Math.max(1, Math.ceil(rows.length / perPage));
    const pages = [];
    for (let p = 0; p < total; p++) {
      const slice = rows.slice(p * perPage, (p + 1) * perPage);
      const O = [];
      /* 页眉 */
      O.push(t2(TM, TM + 4, meta.title || '装柜明细表', 14, { weight: 'bold' }));
      O.push(t2(TW - TM, TM + 4, meta.project || '', 10, { anchor: 'end', weight: 'bold' }));
      O.push(t2(TM, TM + 12.5, `载具 ${meta.vehName || ''}   货号 ${meta.projectNo || '—'}   日期 ${meta.date || ''}`,
        8.5, { fill: '#333' }));
      // 页码: 本柜第 N/M 页 + 全册页序。
      // 一柜明细跨多页时, 各页页眉必须能区分 —— 否则分出来的页看起来完全一样。
      // meta.pageIndex/pageTotal 是"第几柜/共几柜"; 本页在柜内的分页由 p/total 给出。
      const inCab = `本柜第 ${p + 1} / ${total} 页`;
      const book = (meta.bookTotal ? `　全册第 ${(meta.bookIndex || 0) + p} / ${meta.bookTotal} 页` : '');
      O.push(t2(TW - TM, TM + 12.5, `${inCab}${book}`, 8.5, { anchor: 'end', fill: '#333' }));
      O.push(line2(TM, TM + 16.5, TW - TM, TM + 16.5, 0.8));

      /* 表头 */
      const top = TM + 20;
      let cx = TM;
      O.push(rect2(TM, top, TW_TOTAL2, 6.5, 0.5, '#ededed'));
      TCOLS.forEach((c, i) => {
        O.push(t2(colX[i] + (c.w * scaleW) / 2, top + 3.25, c.t, 7.5, { anchor: 'middle', weight: 'bold' }));
        cx += c.w * scaleW;
      });
      TCOLS.forEach((c, i) => {
        O.push(line2(colX[i], top, colX[i], top + 6.5 + slice.length * TROW, 0.25));
      });
      O.push(line2(TM + TW_TOTAL2, top, TM + TW_TOTAL2, top + 6.5 + slice.length * TROW, 0.25));

      /* 表体 */
      slice.forEach((r, ri) => {
        const y = top + 6.5 + ri * TROW;
        TCOLS.forEach((c, i) => {
          const v = r[c.k] == null ? '' : String(r[c.k]);
          const left = (c.k === 'name' || c.k === 'spec');
          const w = c.w * scaleW;
          O.push(t2(left ? colX[i] + 1 : colX[i] + w / 2, y + TROW / 2, v, 7.5,
            left ? { anchor: 'start' } : { anchor: 'middle' }));
        });
        O.push(line2(TM, y + TROW, TM + TW_TOTAL2, y + TROW, 0.25));
      });
      O.push(rect2(TM, top, TW_TOTAL2, 6.5 + slice.length * TROW, 0.5));

      /* 页脚: 校验摘要 + 声明 */
      let fy2 = TH - TM - 16;
      if (meta.summary && meta.summary.length) {
        O.push(t2(TM, fy2, meta.summary[0], 8.5, { weight: 'bold' }));
        meta.summary.slice(1).forEach((s, i) => O.push(t2(TM, fy2 + 6 + i * 5.5, s, 8, { fill: '#333' })));
      }
      O.push(line2(TM, TH - TM - 6, TW - TM, TH - TM - 6, 0.35));
      O.push(t2(TM, TH - TM - 2.5, '本表为几何装载方案记录（位置 / 体积 / 重量 / 重心坐标），不含绑扎强度、轴荷分配与重心稳定性验算。',
        7.5, { fill: '#333' }));
      O.push(t2(TW - TM, TH - TM - 2.5, `制图 ____________    审核 ____________`, 7.5, { anchor: 'end', fill: '#333' }));

      pages.push(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${TW}mm" height="${TH}mm" viewBox="0 0 ${TW} ${TH}">
${O.join('\n')}
</svg>`);
    }
    return pages;
  }

  return { drawSheet, drawTableSheets, tableRowsPerPage, PW, PH, FS, textW, wrapText, ellipsize };
});
