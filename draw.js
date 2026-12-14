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
  /** 单柜序号(种类)数的图面可读上限: 超过后序号只能定位、认不出号, 说明栏会提示以明细表为准 */
  const LABEL_READABLE_MAX = 60;
  /* 单张 A3 上允许的**件数**上限 —— 决定"这张图还能不能标清"的真正上限。
     图上每个件都要一个圈号, 圈号直径 3.5~6.6 mm; 件数越多, 圈号越挤, 叠压越严重。
     超过此数就沿柜长拆成多张图 (planSegments), 每张图件数回到上限内。
     60 件/张 是按"每件一个圈号、圈号直径约 5 mm、图面宽度 356 mm"估的:
     沿柜长方向排 60 个圈号约需 300 mm, 加上引出标注的余量, 已接近满页。 */
  const PIECES_PER_SHEET_MAX = 60;
  /* 图框分区标记 (GB/T 14689 的「图框分区代号」: 横向 1~8 区、纵向 A~D 区,
     供多张图纸互相引用, 如「见 C3」)。
     属于**可选**约定, 不是强制条款; 且它画在图框外的页边距里,
     在屏幕上会让整张图看着「最外面一圈刻度」, 反而干扰读图。
     本工具的图纸靠图号(LD-A-01 / -DA)互相引用, 不靠分区代号,
     故默认关闭; 需要时把这里改成 true 即可恢复。 */
  const FRAME_ZONE_MARKS = false;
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

  /* 微软雅黑实测字宽表(em, 113px 量取): 索引 0 = 空格(code 32)。
     原粗估模型把西文一律按 0.55em, 对小写/大写低估 3%~60%(m=0.88, A=0.71, W=0.97),
     于是"折行/截断"算出的宽度小于实际渲染宽度 —— 说明栏长句会压到图框线上。
     故凡是"排不排得下"的判定一律改用实测字宽(textWa)。 */
  const ASCII_W = [0.2920,0.3097,0.4336,0.6372,0.5841,0.8938,0.8673,0.2566,0.3363,0.3363,0.4513,0.7434,0.2389,0.4336,0.2389,0.4248,0.5841,0.5841,0.5841,0.5841,0.5841,0.5841,0.5841,0.5841,0.5841,0.5841,0.2389,0.2389,0.7434,0.7434,0.7434,0.4867,1.0354,0.7080,0.6283,0.6726,0.7611,0.5487,0.5310,0.7434,0.7699,0.2920,0.3982,0.6372,0.5133,0.9735,0.8142,0.8142,0.6106,0.8142,0.6549,0.5752,0.5752,0.7434,0.6726,1.0177,0.6460,0.6018,0.6195,0.3363,0.4159,0.3363,0.7434,0.4513,0.2920,0.5487,0.6372,0.5044,0.6372,0.5664,0.3451,0.6372,0.6195,0.2655,0.2655,0.5487,0.2655,0.9381,0.6195,0.6372,0.6372,0.6372,0.3805,0.4602,0.3717,0.6195,0.5221,0.7876,0.5044,0.5310,0.4956,0.3363,0.2655,0.3363,0.7434];
  const SPECIAL_W = { 0x2014: 1.0796, 0x2026: 0.8142, 0x00B7: 0.2389, 0x00D7: 0.7434, 0x00F7: 0.7434, 0x00B1: 0.7434 };

  /** 文本宽度(mm, 实测字宽): 用于折行/截断判定 */
  function textWa(s, sizePt) {
    const em = mm(sizePt);
    let w = 0;
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c < 128) w += ASCII_W[c - 32] * em;
      else w += (SPECIAL_W[c] != null ? SPECIAL_W[c] : 1) * em;   // 中日韩与全角标点 = 1em
    }
    return w;
  }

  /** 文本宽度(mm): 与 textWa 同源(实测字宽)。
      旧版是"中文 1em / 西文 0.55em"的粗估, 对小写与数字低估 3%~30%,
      于是所有"放不放得下"的判定都偏乐观 —— 文字会压到框线或相邻标注上。
      现统一走实测字宽, 粗估模型已废弃。 */
  function textW(s, sizePt) {
    return textWa(s, sizePt);
  }
  /** 超宽截断为 … (按实测字宽, 保证截断后确实放得下) */
  function ellipsize(s, maxMm, sizePt) {
    s = String(s == null ? '' : s);
    if (maxMm <= 0) return '';
    if (textWa(s, sizePt) <= maxMm) return s;
    const ell = '…';
    let out = '';
    for (const ch of s) {
      if (textWa(out + ch + ell, sizePt) > maxMm) break;
      out += ch;
    }
    return out + ell;
  }
  /** 行首禁则: 闭合标点不落行首(避头尾) */
  const CLOSE_PUNCT = '。，、；：！？）】》」』”’…·%';

  /** 中英混排自动折行 (西文单词尽量不拆; 标点不落行首) */
  function wrapText(s, maxMm, sizePt) {
    const out = [];
    String(s == null ? '' : s).split('\n').forEach(para => {
      const tokens = para.match(/[A-Za-z0-9.%×÷≥≤\-\/()]+|\s+|[\s\S]/g) || [];
      let cur = '', curW = 0;
      const flush = () => { out.push(cur.replace(/\s+$/, '')); cur = ''; curW = 0; };
      tokens.forEach(t => {
        const w = textWa(t, sizePt);
        if (curW + w > maxMm && cur.trim() !== '') {
          // 下一行若以闭合标点开头, 把本行末字一并带下去 —— 否则会出现行首孤零零一个句号
          let carry = '';
          if (CLOSE_PUNCT.indexOf(t[0]) >= 0) {
            const m = cur.match(/^(.*)(\S)$/s);
            if (m && m[1].trim() !== '') { carry = m[2]; cur = m[1]; curW = textWa(cur, sizePt); }
          }
          flush();
          cur = carry; curW = textWa(cur, sizePt);
          if (/^\s+$/.test(t)) return;
        }
        cur += t; curW += w;
      });
      flush();
    });
    return out;
  }

  /* ------------------------------ SVG 基元 ------------------------------ */
  function rect(o) {
    const a = o.a || {};
    return `<rect x="${fx(o.x)}" y="${fy(o.y + o.h)}" width="${fx(o.w)}" height="${fx(o.h)}"` +
      ` fill="${a.fill || 'none'}"${a.stroke ? ` stroke="${a.stroke}"` : ''}` +
      `${a.sw ? ` stroke-width="${a.sw}"` : ''}${a.ls ? ` stroke-dasharray="${a.ls}"` : ''}` +
      `${a.cls ? ` class="${a.cls}"` : ''}${a.op ? ` opacity="${a.op}"` : ''}/>`;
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
      `${a.stroke ? ` stroke="${a.stroke}"` : ''}${a.sw ? ` stroke-width="${a.sw}"` : ''}` +
      `${a.cls ? ` class="${a.cls}"` : ''}/>`;
  }
  function text(o) {
    const a = o.a || {};
    const size = f(mm(a.size || 7), 2);
    const anchor = a.anchor === 'middle' ? 'middle' : (a.anchor === 'end' ? 'end' : 'start');
    const base = a.baseline === 'center' ? 'central' : (a.baseline === 'top' ? 'text-before-edge' : 'alphabetic');
    const rot = a.rot ? ` transform="rotate(${a.rot} ${fx(o.x)} ${fy(o.y)})"` : '';
    // 白描边宽度: 必须按字号等比缩放, 不能写死。
    //   描边画在字形**下面**并向外扩张, 所以它既是"盖住身后线条的保护圈",
    //   也是"字周围的白底" —— 两头都要顾:
    //     · 太宽 → 白底远大于字, 密集图面上到处是白斑(旧版固定 1.7mm,
    //       7pt 品名的白底比字还高一圈, 一眼看去像糊掉);
    //     · 太窄 → 盖不住身后 0.8mm 宽的件框线, 线会从字里穿过去。
    //   取 max(0.86mm 盖住线宽, min(0.32 em, 调用方给的宽))。
    const haloAuto = Math.max(0.86, Math.min(a.bboxW || 1.6, mm(size) * 0.32));
    const bx = a.bbox ? ` paint-order="stroke" stroke="#fff" stroke-width="${f(haloAuto, 2)}" stroke-linejoin="round"` : '';
    const lines = String(o.s == null ? '' : o.s).split('\n');
    const open = `<text x="${fx(o.x)}" y="${fy(o.y)}" font-family="${FONT}" font-size="${size}"` +
      `${a.cls ? ` class="${a.cls}"` : ''}` +
      ` fill="${a.fill || '#000'}" text-anchor="${anchor}" dominant-baseline="${base}"` +
      `${a.weight ? ` font-weight="${a.weight}"` : ''}${rot}${bx}>`;
    if (lines.length === 1) return open + esc(lines[0]) + '</text>';
    const lh = mm(a.size || 7) * (a.lineHeight || 1.5);
    let inner = '';
    lines.forEach((p, i) => { inner += `<tspan x="${fx(o.x)}" y="${fy(o.y - i * lh)}">${esc(p)}</tspan>`; });
    return open + inner + '</text>';
  }

  /* ------------------------------ 件号圈号 ------------------------------ */
  /*  圈号用 SVG 现画(白底黑圈 + 加粗数字), 不用 Unicode ①:
      ① 只到 ⑳, 而件号是全局编号可达三位数; 且 7pt 下圈里字形会糊。
      圈径随位数增大, 圈内字号随位数降低(9 / 8 / 7pt, 7pt 为工程下限)。 */
  const BADGE_GAP = 0.8;                                   // 同位多件时圈与圈的净距(mm)
  const BADGE_SPEC = {
    1: { r: 1.75, fs: FS.label },
    2: { r: 2.25, fs: 8 },
    3: { r: 2.70, fs: 7 },
    4: { r: 3.30, fs: 7 }
  };
  /** 件号 → 圈号几何 [{s, r, fs, w, h}] */
  function badgeOf(uids) {
    return (uids || []).map(u => {
      const t = String(u);
      const spec = BADGE_SPEC[Math.min(4, t.length)] || BADGE_SPEC[4];
      return { s: t, r: spec.r, fs: spec.fs, w: 2 * spec.r, h: 2 * spec.r };
    });
  }
  /** 一组圈号的整体占位尺寸(横向并排) */
  function badgeGroup(badges) {
    let w = 0, h = 0;
    badges.forEach((b, i) => { if (i) w += BADGE_GAP; w += b.w; if (b.h > h) h = b.h; });
    return { w, h };
  }
  /** 画一组圈号: 白底黑圈 + 加粗数字
      ext: true = 引出标注的圈号(画在件框外, 靠引线指回所属件) */
  function drawBadges(O, badges, cx, cy, ext, view) {
    const total = badgeGroup(badges).w;
    // view: 'plan'(俯视图) | 'sec'(纵剖面/横断面)。
    // 断面/剖面是投影, 箱体框天然互相叠压 —— 归属判定必须按视图分别处理,
    // 不能把剖面里"号落在好几个框内"当成俯视图那样的归属歧义。
    const cls = (ext ? 'badge ext' : 'badge') + (view === 'sec' ? ' sec' : '');
    let x = cx - total / 2;
    badges.forEach(b => {
      const bx = x + b.r;
      O.push(circle({ x: bx, y: cy, r: b.r, a: { fill: '#fff', stroke: '#000', sw: 0.3, cls } }));
      O.push(text({ x: bx, y: cy, s: b.s,
        a: { size: b.fs, weight: 'bold', anchor: 'middle', baseline: 'center', cls: 'bnum' } }));
      x += b.w + BADGE_GAP;
    });
  }

  /** 填充 + 剖面线 + 边框 (分层绘制, 避免剖面线压住边框)
      cls: 给边框加类名, 供 check_legibility.py 识别"件框"(俯视图 cg / 剖面 cx) */
  function hatchedBox(O, x, y, w, h, hatchId, cls) {
    if (h <= 0 || w <= 0) return;
    O.push(rect({ x, y, w, h, a: { fill: '#efefef' } }));
    O.push(rect({ x, y, w, h, a: { fill: `url(#${hatchId})` } }));
    O.push(rect({ x, y, w, h, a: { stroke: '#000', sw: 0.8, cls } }));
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

  /* ---------------------- 序号(种类)与分段 ---------------------- */
  /** 种类键: 品名 + 规格 + 包装 + 毛重 + 长宽高(长宽取小/大, 旋转不拆类)。
   *  与 drawSheet 内部的 KIND_KEY 必须一致 —— 同一规格只编一个序号 (GB/T 4458.4)。 */
  function kindKeyOf(p) {
    return [
      p.pkg.name || '', p.pkg.spec || '', p.pkg.packType || '',
      Math.round(p.pkg.gross || 0),
      Math.min(p.l, p.w), Math.max(p.l, p.w), p.h
    ].join('|');
  }
  /** 全柜序号映射: 种类键 → 序号(按该种类在清单中首次出现的顺序), 并展开到 uid。
   *  工程图与三维视图必须用同一套号 —— 各自算一遍迟早漂移, 所以只此一处实现。 */
  function kindSeqMap(plan) {
    const byKind = new Map(), byUid = new Map(), rep = new Map(), qty = new Map();
    (plan || []).forEach(p => {
      const k = kindKeyOf(p);
      if (!byKind.has(k)) byKind.set(k, byKind.size + 1);
      byUid.set(p.pkg.uid, byKind.get(k));
      const cur = rep.get(k);
      if (cur === undefined || p.pkg.uid < cur) rep.set(k, p.pkg.uid);
      qty.set(k, (qty.get(k) || 0) + 1);
    });
    // rep: 种类键 → 代表件 uid(最小者, 图上标号就标它); qty: 种类键 → 全柜件数
    return { byKind: byKind, byUid: byUid, kinds: byKind.size, rep: rep, qty: qty };
  }
  /** 唯一件号: 柜号-圈号-同圈内件序, 形如 A-18-04 = 柜 A / 圈号 18 / 该圈号下第 4 件。
   *  圈号(种类序号)的口径只有 kindSeqMap 一处; 件号在圈号之下再细分, 用于**逐件**定位:
   *  明细表页坐标表、坐标 CSV、三维视图悬停/选中。
   *  工程图主视图**不**标件号 —— 主视图有 7pt 字号下限与零压字约束, 加件号必然叠压。
   *  同圈内件序按**装载清单顺序**(plan 数组下标)编号, 与明细表页的「件序」口径一致。 */
  function pieceIdMap(plan, tag) {
    const K = kindSeqMap(plan);
    const seen = new Map();                 // 圈号 → 已编号件数
    const out = new Map();                  // uid → { id, seq, idx }
    (plan || []).forEach(p => {
      const uid = p.pkg.uid;
      const seq = K.byUid.get(uid);
      if (seq == null) return;
      const idx = (seen.get(seq) || 0) + 1;
      seen.set(seq, idx);
      const ix = idx < 10 ? '0' + idx : String(idx);
      out.set(uid, { id: (tag == null ? '' : String(tag)) + '-' + seq + '-' + ix, seq: seq, idx: idx });
    });
    return out;
  }
  /** 一柜的种类数(= 序号个数) */
  function countKinds(plan) {
    const s = new Set();
    (plan || []).forEach(p => s.add(kindKeyOf(p)));
    return s.size;
  }
  /**
   * 把一柜的装载沿柜长方向切成若干段, 使每段的序号(种类)数不超过 maxKinds。
   *
   * 为什么要拆: 单柜上百件时, 即使按种类编号, 一张 A3 上几十个圈号也会互相压盖、
   * 归属不可辨。工程制图的常规做法是分区放大图 —— 每张图只画柜内一段。
   *
   * 切分点必须落在箱与箱之间: 绝不能把一个箱体切成两半, 否则图上无法对实物。
   * 因此按 x 排序后贪心成段 —— 一旦加入下一件会使本段种类数超限, 就地断开。
   */
  function planSegments(plan, maxKinds) {
    const items = (plan || []).slice();
    if (!items.length) return [];
    const limit = Math.max(1, maxKinds || 60);
    /* 拆图判据有两个, 谁先到谁拆:
       ① 种类数 ≤ limit —— 序号位数(圈径)由此确定, 种类多了圈就变粗;
       ② 件数 ≤ PIECES_PER_SHEET_MAX —— 图上**每个件都要一个圈号**,
          一张图上圈号总数 = 件数。圈号直径 3.5~6.6 mm, 挤在一起必然叠压,
          故真正决定"这张图还能不能标清"的是件数, 不是种类数。
          (早期只按种类数拆: 同种 60 件只画 18 个号, 大量箱体在图上无号。) */
    const piecesLimit = PIECES_PER_SHEET_MAX;
    if (countKinds(items) <= limit && items.length <= piecesLimit) {
      return [{ items: items, x0: Math.min(...items.map(p => p.x)),
                x1: Math.max(...items.map(p => p.x + p.l)), kinds: countKinds(items) }];
    }
    const sorted = items.slice().sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);
    const segs = [];
    let cur = [], kinds = new Set();
    sorted.forEach(p => {
      const k = kindKeyOf(p);
      const overKinds = !kinds.has(k) && cur.length && kinds.size >= limit;
      const overPieces = cur.length && cur.length >= piecesLimit;
      if (overKinds || overPieces) {
        segs.push(cur); cur = []; kinds = new Set();
      }
      cur.push(p); kinds.add(k);
    });
    if (cur.length) segs.push(cur);
    return segs.map(sg => ({
      items: sg,
      x0: Math.min(...sg.map(p => p.x)),
      x1: Math.max(...sg.map(p => p.x + p.l)),
      kinds: countKinds(sg)
    }));
  }

  /** 一柜的木箱堆码总高 (mm) —— 与 drawSheet 内部口径一致 */
  function woodStackMaxOf(plan) {
    const woods = (plan || []).filter(p => p.pkg.packType === '木箱');
    const par = woods.map((_, i) => i);
    const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[par[i]]; } return i; };
    for (let i = 0; i < woods.length; i++) for (let j = i + 1; j < woods.length; j++) {
      const a = woods[i], b = woods[j];
      if (a.x < b.x + b.l && b.x < a.x + a.l && a.y < b.y + b.w && b.y < a.y + a.w) {
        const ra = find(i), rb = find(j); if (ra !== rb) par[rb] = ra;
      }
    }
    const grp = {};
    woods.forEach((p, i) => { (grp[find(i)] = grp[find(i)] || []).push(p); });
    let mx = 0;
    Object.values(grp).forEach(g => {
      if (g.length < 2) return;
      mx = Math.max(mx, Math.max(...g.map(p => p.z + p.h)) - Math.min(...g.map(p => p.z)));
    });
    return mx;
  }

  /* ------------------------------ 局部放大区 ------------------------------ */
  /* 1:45 的 A3 上, 序号圈外径 3.5~6.6 mm; 而 40×40 mm 的小件在纸上只有 0.9 mm 见方 ——
     圈号比件框还大, 物理上根本放不下; 几十个号挤在巴掌大一块里必然叠压,
     这不是排版没排好, 是"标注不可能清晰"。
     工程制图的标准解法是**局部放大图**: 主图上把该区域圈出来、只画件框,
     另出局部放大图, 用更大的比例把件画开, 圈号就能各就各位。 */
  const DETAIL_SCALES = [2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40];
  const DETAIL_AVAIL_W = 356;   // 局部放大图的可用宽(mm): 视图区 x=46~402
  const DETAIL_AVAIL_H = 146;   // 局部放大图的可用高(mm): 视图区 y=118~264

  /** 序号圈外径(mm): 与 BADGE_SPEC 的半径一致 (1/2/3/4 位数) */
  function badgeDia(no) {
    const n = String(no == null ? 1 : no).length;
    return [3.5, 4.5, 5.4, 6.6][Math.min(3, Math.max(0, n - 1))];
  }

  /**
   * 找出需要局部放大的小件区。
   * 判据: 件框在纸面上的短边 < 该件序号圈外径 + 留量 → 圈号放不进件框。
   * 聚类: 先按 500 mm 网格分格, 再把相邻格(8 邻域)连通成簇, 最后按件的包围盒收敛。
   * 返回 [{ id, x0, x1, y0, y1, items, minItem, maxScale }]
   */
  function detectDetailZones(plan, seqMap, scale) {
    const S = 1 / (scale || 45);
    const items = plan || [];
    if (!items.length) return [];
    const diaOf = p => {
      const no = seqMap ? seqMap[p.pkg.uid] : null;
      return badgeDia(no || 1);
    };
    const small = items.filter(p => Math.min(p.l * S, p.w * S) < diaOf(p) + 0.8);
    if (small.length < 8) return [];              // 零星几件不值得单独出图
    // 网格聚类
    const CELL = 500;
    const cellOf = p => [Math.floor(p.x / CELL), Math.floor(p.y / CELL)];
    const cells = new Map();
    small.forEach(p => {
      const k = cellOf(p).join(',');
      (cells.get(k) || cells.set(k, []).get(k)).push(p);
    });
    // 8 邻域连通
    const seen = new Set(), groups = [];
    cells.forEach((v, k) => {
      if (seen.has(k)) return;
      const [cx, cy] = k.split(',').map(Number);
      const stack = [[cx, cy]], grp = [];
      seen.add(k);
      while (stack.length) {
        const [gx, gy] = stack.pop();
        grp.push(...(cells.get(gx + ',' + gy) || []));
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
          const nk = (gx + dx) + ',' + (gy + dy);
          if (!cells.has(nk) || seen.has(nk)) continue;
          seen.add(nk); stack.push([gx + dx, gy + dy]);
        }
      }
      groups.push(grp);
    });
    const zones = [];
    groups.forEach(g => {
      if (g.length < 6 && g.length < small.length * 0.12) return;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, minItem = Infinity;
      g.forEach(p => {
        x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + p.l);
        y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y + p.w);
        minItem = Math.min(minItem, Math.min(p.l, p.w));
      });
      // 局部放大后仍要放得下圈号: 该区最小的件在纸上至少要有一个圈号那么高
      // (局部图的比例是绝对比例, 与主图比例无关)
      const dmax = Math.max(...g.map(p => diaOf(p)));
      const cap = minItem / (dmax + 0.8);
      if (!(cap > 0.6)) return;              // 实在太小, 放大也没用 → 留在主图
      // 比例取"不超过 cap 的最大档" —— 比例越大, 同样大小的一块区域在纸上越小,
      // 需要出的局部图就越少; 而圈号仍然放得下(这正是 cap 的含义)。
      let sc = DETAIL_SCALES[0];
      for (const v of DETAIL_SCALES) if (v <= cap + 1e-9) sc = v;
      // 一块区域在比例 sc 下最多能画多大(纸面 mm → 实际 mm)
      const tileW = DETAIL_AVAIL_W * sc * 0.90;
      const tileH = DETAIL_AVAIL_H * sc * 0.85;
      // 过大的簇按"能放得下的块"切开: 先沿 y 分带, 带内沿 x 分列, 件按中心归块。
      // 带宽均分(而不是切到最后剩一条窄带) —— 窄带里往往只有两三件, 白占一张 A3。
      const nBands = Math.max(1, Math.ceil((y1 - y0) / tileH));
      const nCols = Math.max(1, Math.ceil((x1 - x0) / tileW));
      const bandH = (y1 - y0) / nBands, colW = (x1 - x0) / nCols;
      for (let bi = 0; bi < nBands; bi++) {
        const bTop = y0 + bi * bandH, bBot = bTop + bandH;
        for (let ci = 0; ci < nCols; ci++) {
          const cLeft = x0 + ci * colW, cRight = cLeft + colW;
          const it = g.filter(p => {
            const cx = p.x + p.l / 2, cy = p.y + p.w / 2;
            return cx >= cLeft && cx < cRight && cy >= bTop && cy < bBot;
          });
          if (!it.length) continue;
          let tx0 = Infinity, tx1 = -Infinity, ty0 = Infinity, ty1 = -Infinity;
          it.forEach(p => {
            tx0 = Math.min(tx0, p.x); tx1 = Math.max(tx1, p.x + p.l);
            ty0 = Math.min(ty0, p.y); ty1 = Math.max(ty1, p.y + p.w);
          });
          // 这一块实际要占多大纸面: 必须放得下(留边距一起算), 且比例不超过 cap
          const pad = Math.max(30, Math.min(tx1 - tx0, ty1 - ty0) * 0.05);
          const lb = Math.max((tx1 - tx0 + 2 * pad) / DETAIL_AVAIL_W,
                              (ty1 - ty0 + 2 * pad) / DETAIL_AVAIL_H);
          // 放不下就降低比例重试(逐档降), 不能一丢了之 ——
          // 丢掉的件在主图上也不标号(它们被判为"圈号放不下"), 于是件号会彻底消失。
          // 真的降到底仍放不下(比例要小于最小档)才放弃, 该块退回主图由主图承担标注。
          let ds = null;
          for (const v of DETAIL_SCALES) { if (v >= lb - 1e-9 && v <= cap + 1e-9) { ds = v; break; } }
          if (ds == null) continue;          // 连最小档都放不下 → 退回主图
          zones.push({ x0: tx0, x1: tx1, y0: ty0, y1: ty1, items: it, pad: pad,
                       minItem: minItem, maxScale: cap, scale: ds });
        }
      }
    });
    // 零星几件不必单独占一张 A3: 并入相邻的块(合并后仍放得下才并)
    for (let i = zones.length - 1; i > 0; i--) {
      const z = zones[i];
      if (z.items.length >= 4) continue;
      const prev = zones[i - 1];
      const mx0 = Math.min(prev.x0, z.x0), mx1 = Math.max(prev.x1, z.x1);
      const my0 = Math.min(prev.y0, z.y0), my1 = Math.max(prev.y1, z.y1);
      const pad = Math.max(30, Math.min(mx1 - mx0, my1 - my0) * 0.05);
      const lb = Math.max((mx1 - mx0 + 2 * pad) / DETAIL_AVAIL_W, (my1 - my0 + 2 * pad) / DETAIL_AVAIL_H);
      if (lb > prev.scale) continue;             // 并进去就放不下了 → 保持独立
      prev.x0 = mx0; prev.x1 = mx1; prev.y0 = my0; prev.y1 = my1; prev.pad = pad;
      prev.items = prev.items.concat(z.items);
      zones.splice(i, 1);
    }
    // 按位置编号(A/B/C…), 同一张图上从上到下、从左到右
    zones.sort((a, b) => (a.x0 - b.x0) || (a.y0 - b.y0));
    zones.forEach((z, i) => { z.id = String.fromCharCode(65 + i); });
    return zones;
  }

  /**
   * 比例选择: 保证版面放得下, 且图面标注的比例 == 实际绘制比例。
   * detail=true(局部放大图): 只有俯视图, 版面宽松; 比例从放大档位里取,
   * 且不得超过 cap(再大圈号也放不进件框, 放大无意义)。
   */
  function pickScale(CL, CW, CH, userScale, detail, cap) {
    const SEC_DIMS = 22, LEGEND_MIN = 26;
    if (detail) {
      const cands = DETAIL_SCALES.filter(sc => !cap || sc <= cap + 1e-9);
      for (const sc of cands) {
        const St = 1 / sc;
        if (CL * St <= DETAIL_AVAIL_W && CW * St <= DETAIL_AVAIL_H) return sc;
      }
      for (const sc of DETAIL_SCALES) {
        const St = 1 / sc;
        if (CL * St <= DETAIL_AVAIL_W && CW * St <= DETAIL_AVAIL_H) return sc;
      }
      return cands.length ? cands[0] : DETAIL_SCALES[0];
    }
    let scale = Math.max(1, Math.round(+userScale || 45));
    const maxScale = Math.min(999, Math.max(scale + 20, Math.ceil((CL + CW) / 3.2) + 10));
    for (let k = 0; k < maxScale; k++) {
      const St = 1 / scale;
      const rightColW = CW * St + 18;               // 横断面 + 尺寸链 + 间隙
      const availW = (L.frameR - rightColW - 8) - L.viewX;
      const availH = (L.viewTop - 100) - (CW + CH) * St - 2 * SEC_DIMS;
      const stripW = (L.frameR - 1.2 - 9.4) - (L.viewX + 4) - (CL + CW) * St;  // 图例条净宽
      if (CL * St <= availW && availH >= 0 && stripW >= LEGEND_MIN) break;
      scale++;
    }
    return scale;
  }

  /**
   * 把一柜的装载出成一组图: 单柜序号(种类)过多时按柜长分段, 每段一张 A3。
   * metaBase 的 drawingNo 自动带段号后缀; 页码由 pageBase/pageTotal 给定(跨柜连排)。
   * 返回 [{svg, meta, seg, key}]
   */
  function renderSheets(container, plan, cons, metaBase, maxSeq, pageBase, pageTotal) {
    const segs = planSegments(plan, maxSeq || 60);
    const gross = (plan || []).reduce((s, p) => s + p.pkg.gross, 0);
    const cbm = (plan || []).reduce((s, p) => s + p.pkg.cbm, 0);
    let mn = Infinity, mx = -Infinity;
    (plan || []).forEach(p => { mn = Math.min(mn, p.x); mx = Math.max(mx, p.x + p.l); });
    if (!isFinite(mn)) { mn = 0; mx = 0; }
    const stats = {
      count: (plan || []).length, kinds: countKinds(plan), gross: gross, cbm: cbm,
      used: mx - mn, stacked: (plan || []).filter(p => p.z > 0).length,
      woodMax: woodStackMaxOf(plan), tailGap: container.L - mx
    };
    // 全柜统一的序号表: 序号 → 种类; 代表件 → 每种 uid 最小的那一件(图上标号就标它)
    // 编号规则只有 kindSeqMap 一处实现 —— 工程图 / 明细表页 / 三维视图都从它取,
    // 各自再算一遍迟早漂移(旧版这里、sheetCount、drawSheet 各有一份)。
    const K = kindSeqMap(plan);
    const seqMap = {};
    (plan || []).forEach(p => { seqMap[p.pkg.uid] = K.byUid.get(p.pkg.uid); });
    // 每个序号的**全柜**件数 —— 图上明细栏的「数量」列必须报全柜数,
    // 否则分区图的「数量 2」与明细表页的「数量 5」会互相打架。
    const kindQty = {};
    K.byKind.forEach((no, k) => { kindQty[no] = K.qty.get(k); });
    // 整柜口径的比例: 判断"件框在纸上有多小"必须用整柜比例(段图与整柜同一比例)
    const sheetScale = pickScale(container.L, container.W, container.H, +(metaBase.scale || 45), false);
    const out = [];
    let sheetNo = pageBase || 0;
    segs.forEach((sg, i) => {
      const meta = Object.assign({}, metaBase);
      meta.stats = stats;
      meta.seqMap = seqMap;
      meta.kindQty = kindQty;
      // 代表件按**段内**判定: 每张分区图上, 该段出现的每个种类都标一次号。
      // 国标允许「必要时多处出现的相同零、部件允许重复标注」——
      // 这样每张图自洽(段内件都有号), 而序号本身仍是全柜统一的一套。
      const segRep = {};
      const segByKind = new Map();
      sg.items.forEach(pp => {
        const k = kindKeyOf(pp);
        const cur = segByKind.get(k);
        if (cur === undefined || pp.pkg.uid < cur) segByKind.set(k, pp.pkg.uid);
      });
      segByKind.forEach(uid => { segRep[uid] = true; });
      meta.repSet = segRep;
      meta.seg = segs.length > 1 ? { i: i + 1, n: segs.length, x0: sg.x0, x1: sg.x1 } : null;
      meta.sheetIndex = ++sheetNo;
      meta.sheetTotal = pageTotal || segs.length;
      if (meta.seg) meta.drawingNo = (metaBase.drawingNo || '') + '-' + (i + 1);
      // 小件簇 → 局部放大图: 主图上只画件框, 号到放大图上标
      const zones = detectDetailZones(sg.items, seqMap, sheetScale);
      meta.detailZones = zones;
      out.push({
        svg: drawSheet({ container: container, plan: sg.items, cons: cons, meta: meta }),
        meta: meta, seg: meta.seg,
        key: meta.seg ? (metaBase.tag + '-' + (i + 1)) : metaBase.tag
      });
      // 局部放大图: 放大区单独成图, 用更大的比例把件画开
      zones.forEach(z => {
        const pad = z.pad || Math.max(30, Math.min(z.x1 - z.x0, z.y1 - z.y0) * 0.05);
        const dx0 = z.x0 - pad, dy0 = z.y0 - pad;
        const dPlan = z.items.map(pp => Object.assign({}, pp, { x: pp.x - dx0, y: pp.y - dy0 }));
        const dMeta = Object.assign({}, metaBase);
        dMeta.stats = stats;
        dMeta.seqMap = seqMap;
        dMeta.kindQty = kindQty;
        dMeta.repSet = segRep;
        dMeta.detailZones = [];
        dMeta.detail = { id: z.id, x0: z.x0, x1: z.x1, y0: z.y0, y1: z.y1, baseScale: sheetScale };
        dMeta.detailCap = z.maxScale;
        dMeta.detailScale = z.scale;
        // 放大图仍归属某个分段: 图号必须带上段号, 否则多段时各段的 A 区会编成同一个
        // 「-DA」, 图号撞车; 说明栏也要讲清它是哪一段的放大区。
        dMeta.seg = meta.seg;
        dMeta.detailParent = true;
        dMeta.vehTitle = '局部放大图 ' + z.id;
        dMeta.drawingNo = (metaBase.drawingNo || '') +
          (meta.seg ? '-' + (i + 1) : '') + '-D' + z.id;
        dMeta.sheetIndex = ++sheetNo;
        dMeta.sheetTotal = pageTotal || segs.length;
        const dVeh = {
          L: (z.x1 - z.x0) + 2 * pad, W: (z.y1 - z.y0) + 2 * pad, H: container.H,
          payload: container.payload, name: container.name
        };
        out.push({
          svg: drawSheet({ container: dVeh, plan: dPlan, cons: cons, meta: dMeta }),
          meta: dMeta, seg: null, detail: z.id,
          key: (meta.seg ? (metaBase.tag + '-' + (i + 1)) : metaBase.tag) + '-D' + z.id
        });
      });
    });
    return out;
  }

  /** 一柜要出几张图(分段图 + 局部放大图) —— 供界面预先算总页数 */
  function sheetCount(container, plan, maxSeq, userScale) {
    const segs = planSegments(plan, maxSeq || 60);
    const scale = pickScale(container.L, container.W, container.H, +(userScale || 45), false);
    const K = kindSeqMap(plan);
    const seqMap = {};
    (plan || []).forEach(p => { seqMap[p.pkg.uid] = K.byUid.get(p.pkg.uid); });
    let n = segs.length;
    segs.forEach(sg => { n += detectDetailZones(sg.items, seqMap, scale).length; });
    return n;
  }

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
  /**
   * 纵向体积分布(与求解器 longProfile 同口径):
   *   货物块按等长段切开(每段约 1 m, 3~10 段), 统计各段堆放体积, 再折算等效堆高。
   *   车头/车尾空档不计入(那是排布选择), 块内空当计入 —— 否则把块拉长就能把偏态刷低。
   */
  function longProfileOf(plan, CW) {
    if (!plan || !plan.length) return null;
    let x0 = Infinity, x1 = -Infinity;
    plan.forEach(p => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + p.l); });
    const span = Math.max(1, x1 - x0);
    const K = Math.max(3, Math.min(10, Math.round(span / 1000)));
    const segLen = span / K;
    const vols = new Array(K).fill(0);
    plan.forEach(p => {
      const b0 = Math.floor((p.x - x0) / segLen);
      for (let i = b0; i < K; i++) {
        const s = x0 + i * segLen, e = s + segLen;
        const ov = Math.min(p.x + p.l, e) - Math.max(p.x, s);
        if (ov > 0) vols[i] += (p.l * p.w * p.h / 1e9) * (ov / p.l);
      }
    });
    const sum = vols.reduce((a, b) => a + b, 0);
    const m = sum / K;
    const cv = m > 0 ? Math.sqrt(vols.reduce((a, v) => a + (v - m) * (v - m), 0) / K) / m : 0;
    const eqH = vols.map(v => (v * 1e9) / (segLen * CW));
    const half = Math.floor(K / 2);
    const front = sum > 0 ? vols.slice(0, half).reduce((a, b) => a + b, 0) / sum : 0;
    return {
      K, segLen, cv, front, eqH, span,
      minH: Math.min.apply(null, eqH), maxH: Math.max.apply(null, eqH)
    };
  }
  function drawSheet(ctx) {
    const C = ctx.container, plan = ctx.plan || [], cons = ctx.cons || {}, meta = ctx.meta || {};
    const CL = C.L, CW = C.W, CH = C.H;
    const T = TERMS[meta.vehType === 'flatbed' ? 'flatbed' : 'container'];   // 载具措辞
    // 局部放大图模式: 只有俯视图 + 明细栏 + 说明 + 标题栏, 不画纵剖面/横断面/图例
    const DETAIL = meta.detail || null;
    const O = [];

    /* ---------- 序号: 按规格种类编号 ----------
       GB/T 4458.4-2003「装配图中零、部件的序号及其编排方法」:
         · 同一装配图中, 规格完全相同的零、部件只编一个序号, 数量填明细栏;
         · 序号一般只标注一次, 必要时多处出现的相同零、部件允许重复标注;
         · 序号应与明细栏中的序号一致。
       旧版给每个物理箱一个号(uid), 与「相同件只编一号」相抵触, 且件数一多图面必然糊。
       现改为按种类编号: 种类键 = 品名 + 规格 + 包装 + 毛重 + 长宽高(长宽取小/大, 旋转不拆类)。
       图上**每个件框都带号**, 同规格重复件标同一个序号(标准的「必要时允许重复标注」);
       逐件起点坐标另由明细表页的坐标表给出。 */
    const KIND_KEY = kindKeyOf;          // 与 planSegments 用同一口径, 避免两处漂移
    const K = kindSeqMap(plan);         // 编号规则只此一处实现(工程图/明细表页/三维视图共用)
    const kindSeq = K.byKind;           // 种类键 → 序号 (1 起, 按首次出现顺序)
    const kindRep = K.rep;              // 种类键 → 代表件 uid (uid 最小者, 图上标号就标在它身上)
    // 序号必须全柜统一: 拆成分区图时各段共用同一套号, 否则第 2 段会从 1 重新开始,
    // 与明细表页的序号对不上。调用方(渲染多张图时)用 meta.seqMap/meta.repSet 传入全柜编号。
    const seqMapExt = meta.seqMap || null;
    const repExt = meta.repSet || null;
    const seqOf = p => seqMapExt ? (seqMapExt[p.pkg.uid] || 0) : kindSeq.get(KIND_KEY(p));
    const isRep = p => repExt ? !!repExt[p.pkg.uid] : (kindRep.get(KIND_KEY(p)) === p.pkg.uid);
    const kindN = kindSeq.size;                // 本图(本段)涉及的种类数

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
    // 木箱堆码总高: 只统计真正叠起来的竖列 (组内 ≥2 件) —— 与求解器 metrics() 同口径。
    // 口径实现只有 woodStackMaxOf 一处(旧版这里另抄了一份并查集)。
    const woodMax = woodStackMaxOf(plan);

    /* ---------- 全柜统计口径 ----------
       单柜序号(种类)过多时, 一张图只画柜内一段(见 planSegments)。
       此时视图只画本段, 但标题栏/说明栏必须仍报全柜的毛重、体积、件数、占长 ——
       否则各段图纸的数字互相打架, 看图的人无法判断哪张是全量。
       调用方通过 meta.stats 传入全柜值; 不传则本图即全量(单段情形)。 */
    const ST = meta.stats || {};
    const sCount = ST.count != null ? ST.count : plan.length;
    const sKindN = ST.kinds != null ? ST.kinds : kindN;
    const sGross = ST.gross != null ? ST.gross : gross;
    const sCbm = ST.cbm != null ? ST.cbm : cbm;
    const sUsed = ST.used != null ? ST.used : used;
    const sStack = ST.stacked != null ? ST.stacked : stackN;
    const sWood = ST.woodMax != null ? ST.woodMax : woodMax;
    const sUtilW = C.payload > 0 ? sGross / C.payload * 100 : 0;
    const sTailGap = ST.tailGap != null ? ST.tailGap : tailGap;
    const sUtilL = CL > 0 ? sUsed / CL * 100 : 0;
    const sUtilV = CL * CW * CH > 0 ? sCbm / (CL * CW * CH / 1e9) * 100 : 0;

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
    // 纵向体积分布(仅平板车): 敞开车板的剖面平不平是看图的人最关心的之一,
    //   说明栏要给出可核对的数(段数 / 等效堆高范围 / 偏态 CV / 前后占比)。
    const LP = (C.type === 'flatbed') ? longProfileOf(plan, CW) : null;

    /* ---------- 比例自适应 (超出版面自动降级) ----------
       比例按整数档位选取, 保证图纸标注比例与实际绘制比例完全一致;
       同时保证俯视图右侧留得出图例条宽度, 图例不会挤到说明栏。 */
    const userScale = Math.max(1, Math.round(+meta.scale || 45));
    const SEC_DIMS = 22;                       // 每个视图组的固定高度(尺寸链+标题)
    const scale = (DETAIL && meta.detailScale) ? meta.detailScale
               : pickScale(CL, CW, CH, userScale, !!DETAIL, meta.detailCap);
    const S = 1 / scale;
    // 比例自动降级不写进图面 —— 图面只呈现最终比例(标题栏「比例」栏), 不暴露内部排版过程
    // 但必须回传给调用方: 下拉框里的"用户请求比例"与"实际出图比例"可能不同,
    // 缩印说明、UI 提示都要用实际值, 否则三者会互相矛盾。
    if (meta) meta.actualScale = scale;

    /* ---------- 图框 ---------- */
    // 只画一条图框线: 左边 25 mm 装订边、其余 10 mm 边距 (GB/T 14689)。
    // 旧版多套了一圈 10 mm 的整圈内框, 视觉上像"两层框", 且与图框线重复。
    O.push(rect({ x: 0, y: 0, w: PW, h: PH, a: { fill: '#fff', stroke: '#000', sw: 1.8 } }));
    O.push(rect({ x: L.bindL, y: 10, w: PW - 10 - L.bindL, h: PH - 20, a: { stroke: '#000', sw: 0.9 } }));
    // 分区标记 (GB/T 14689): 横向 1~8 区画在图框上边外侧, 纵向 A~D 区画在左侧装订边内 ——
    // 便于图纸互相引用 (如"见 C3")。默认关闭(见 FRAME_ZONE_MARKS)。
    if (FRAME_ZONE_MARKS) {
      const fx = L.bindL, fw = PW - 10 - L.bindL, fy = 10, fh = PH - 20;
      const zoneCol = 8, zoneRow = 4;
      for (let i = 1; i < zoneCol; i++) {
        const x = fx + fw * i / zoneCol;
        O.push(line({ x1: x, y1: fy + fh, x2: x, y2: fy + fh + 2.2, a: { sw: 0.35 } }));
        O.push(text({ x: x, y: fy + fh + 3.6, s: String(i),
          a: { size: FS.legend, anchor: 'middle', baseline: 'middle' } }));
      }
      for (let i = 0; i < zoneRow; i++) {
        const y = fy + fh * i / zoneRow;
        O.push(line({ x1: fx - 2.2, y1: y, x2: fx, y2: y, a: { sw: 0.35 } }));
        O.push(text({ x: fx - 3.8, y: y, s: 'ABCD'[i],
          a: { size: FS.legend, anchor: 'middle', baseline: 'middle' } }));
      }
    }

    /* ---------- 断面位置 (俯视图剖切线与横断面图同源, 只此一处计算) ----------
       ① = 货物块首断面 (货物块整体平移后柜门端可能无货, 断面须落在有货处);
       ② = 最密断面 (若与①内容相同则改取次密断面)。
       俯视图上的剖切线必须落在这两个 x 上 —— 不得在图面另算一套。 */
    const doorX = blkMin;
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
    const hasSec2 = Math.abs(bestx - doorX) > 1;          // ② 断面是否存在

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
    // 局部放大图不画重心十字: 那是"该局部区域的合成重心", 对装载判断没有意义,
    // 反而会被误当成全柜重心(全柜重心在主图上)。
    const cogPt = (tw > 0 && !DETAIL) ? { x: planX + cogX * S, y: planBot + cogY * S, r: 4.6 } : null;
    const planTexts = [];                                   // 俯视图已排文字的包围盒
    const namedKinds = new Set();                           // 已写过品名的序号组合(同种只写一次品名)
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
    /* 引出标注(乐高说明书式): 件框边锚点 → 45° 斜线 → 水平段 → 圈号。
       斜线长 / 水平段长逐档加大, 圈号落在水平段末端之外, 引线指向所属件。 */
    const LEADER_L = [2.2, 3.0, 3.6, 4.4, 5.0, 6.0, 7.2];   // 斜线段长度(mm)
    const LEADER_S = [1.4, 2.0, 2.6, 3.4];                    // 水平段长度(mm)
    const leaderCands = (X, Y, W, H, g) => {
      const out = [];
      const mk = (ax, ay, dx, dy, L, S) => {
        const ex = ax + dx * L, ey = ay + dy * L;           // 拐点
        const hx = ex + dx * S;                             // 水平段末端
        out.push({ cx: dx < 0 ? hx - g.w / 2 : hx + g.w / 2, cy: ey,
                   seg: [[ax, ay], [ex, ey], [hx, ey]] });
      };
      /* 锚点取 7 档: 密集工况下相邻件的引出位高度重叠, 锚点太少就会撞在一起
         (实测 vTiny_A-4 圈圈叠压 9 对, 圆心距最小仅 1.37 mm)。 */
      const ts = [0.5, 0.2, 0.35, 0.65, 0.8, 0.1, 0.9];
      for (const L of LEADER_L) for (const S of LEADER_S) {
        ts.forEach(t => {                                    // 左右侧锚点
          const ay = Y + H * t;
          mk(X, ay, -1, 1, L, S); mk(X, ay, -1, -1, L, S);
          mk(X + W, ay, 1, 1, L, S); mk(X + W, ay, 1, -1, L, S);
        });
        ts.forEach(t => {                                    // 上下侧锚点
          const ax = X + W * t;
          mk(ax, Y + H, -1, 1, L, S); mk(ax, Y + H, 1, 1, L, S);
          mk(ax, Y, -1, -1, L, S); mk(ax, Y, 1, -1, L, S);
        });
      }
      return out;
    };
    // 圈号占位与货物矩形的重叠面积(引出位尽量落在空白处)
    const cargoOverlapArea = (b) => {
      let t = 0;
      for (const r of cargoRects) {
        const ix = Math.min(b.x1, r.x1) - Math.max(b.x0, r.x0);
        const iy = Math.min(b.y1, r.y1) - Math.max(b.y0, r.y0);
        if (ix > 0 && iy > 0) t += ix * iy;
      }
      return t;
    };
    // 本图要出局部放大区的小件簇(主图上只留件框, 号到放大图上标)
    const zones = meta.detailZones || [];
    /* 放大区成员必须按 **uid 集合** 判定, 不能按几何包围盒:
       放大区框是"这块区域整体放大", 区域里除小件簇成员外还可能有别的件;
       早期用 bbox 包含判断, 结果放大区框一旦罩住大半个柜子,
       那些并不在放大图上的件也被当成"在放大区"而跳过标号,
       而放大图上又没有它们 —— 件号就此消失 (实测 narrowStrip 60 件缺 15 个号)。
       故此处建立 uid 集合, 只认真正被画进放大图的件。 */
    const zoneUid = new Set();
    zones.forEach(z => (z.items || []).forEach(p => zoneUid.add(p.pkg.uid)));
    const inZoneUid = p => zoneUid.has(p.pkg.uid);
    /* 局部放大区的索引圈(圈字母)必须先占位, 件号圈号要避开它:
       索引圈是白底实心圆, 后画会盖住先画的件号 —— 结果那个件号看不见。
       (实测 vTiny_A-2: 索引「A」压住一个件号圈, 检查器报 1 对重叠。) */
    const ZONE_MARK_R = 3.3;
    const zoneMarks = (!DETAIL ? zones : []).map(z => ({
      x: planX + z.x0 * S + ZONE_MARK_R + 0.5,
      y: planBot + z.y0 * S + Math.max(1.2, (z.y1 - z.y0) * S) - ZONE_MARK_R - 0.5
    }));
    const markHit = (x0, x1, y0, y1) => zoneMarks.some(m =>
      x1 > m.x - ZONE_MARK_R - 0.3 && m.x + ZONE_MARK_R + 0.3 > x0 &&
      y1 > m.y - ZONE_MARK_R - 0.3 && m.y + ZONE_MARK_R + 0.3 > y0);
    Object.values(pgroups).forEach(items => {
      const b = items[0];
      // 该组里的代表件是否已被放大图接管(接管后号在放大图上标)
      const repsIn = items.filter(isRep);
      const inZone = !DETAIL && repsIn.length > 0 && repsIn.every(inZoneUid);
      const X = planX + b.x * S, Y = planBot + b.y * S, W = b.l * S, H = b.w * S;
      O.push(rect({ x: X, y: Y, w: W, h: H, a: { fill: '#efefef', stroke: '#000', sw: 0.8, cls: 'cg' } }));
      const hasStack = items.some(p => p.z > 0);
      if (hasStack) O.push(rect({ x: X, y: Y, w: W, h: H, a: { stroke: '#000', sw: 0.8, ls: '1.2 0.8', cls: 'cg' } }));
      const hits = (x0, x1, y0, y1) => cogHit(x0, x1, y0, y1);
      // 局部放大区: 主图上只画件框, 圈号改到局部放大图去标 ——
      // 件框比圈号还小的时候, 在主图上怎么排都是一团叠压, 属物理上不可能清晰。
      if (inZone) {
        // 埋点: 该件被移交到局部放大图, 号在放大图上标 —— 覆盖率核对时不算漏标
        (meta.deferredCover || (meta.deferredCover = [])).push(
          items.map(p => p.pkg.uid));
        return;
      }
      /* 序号: 每个件都标 —— 不再只标「代表件」。
         GB/T 4458.4 前半句「相同零、部件只编一个序号」管的是**明细栏**的编号口径
         (一个种类一行, 数量另列); 后半句「必要时多处出现的相同零、部件允许重复标注」
         管的是**图面**: 同一个序号可以在多处重复写出。
         早期只标全局代表件, 于是同种规格的其它件在图上一个号都没有 ——
         读图的人看到大片无号箱体, 根本认不出是哪一件 (实测 container_A 俯视
         43 个件框只有 18 个号)。故改为: 每个件框都带号, 同种重复标同一个号。 */
      const seqs = [...new Set(items.map(seqOf))].sort((a, b) => a - b);
      const badges = badgeOf(seqs);
      const label = seqs.join('+');                          // 说明栏/索引用
      const bg = badgeGroup(badges);                         // 圈号组占位尺寸
      const fits = (x0, x1, y0, y1) =>
        x0 >= X + 0.2 && x1 <= X + W - 0.2 && y0 >= Y + 0.2 && y1 <= Y + H - 0.2;
      // 品名先排, 件号再避让 —— 两者不得叠字, 也都不得压在角标/重心上。
      // 品名仍只在**该种第一次出现**的件框上写: 同一个名字重复写满全图既密又无信息量。
      let nameBox = null;
      const nmKey = seqs.join('+');
      const firstOfKind = !namedKinds.has(nmKey);
      if (firstOfKind && seqs.length && W >= 22 && H >= 11) {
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
            namedKinds.add(nmKey);
            break;
          }
        }
      }
      /* 圈号落位(三级, 件号绝不丢):
         ① 盒内 —— 圈号整块放进件框, 与品名/其它圈号互斥;
         ② 盒外 —— 引出标注: 45° 斜线 + 水平段 + 圈号(乐高说明书式);
         ③ 都放不下 —— 圈号压在**本件**边线上(白底可读), 说明栏注明。 */
      // 本组没有代表件时整段跳过 —— 同种箱体不重复标号 (GB/T 4458.4「相同件只编一个序号」)
      if (!seqs.length) return;
      const bgBox = (cx, cy) => ({ x0: cx - bg.w / 2, x1: cx + bg.w / 2, y0: cy - bg.h / 2, y1: cy + bg.h / 2 });
      const bgFree = (b) => !planTexts.some(q => q.lbl
        ? lblHit(b.x0, b.x1, b.y0, b.y1, q, BADGE_GAP)
        : nameHit(b.x0, b.x1, b.y0, b.y1, q, BADGE_GAP));
      /* 圈与圈的**圆心距**判定: 引出号的水平段很短, 相邻两件的引出号挨在一起时,
         外接框可能不重叠, 但两个圈在视觉上已经压住 (实测 vTiny_A-1 叠压 11 对,
         圆心距 3.08 mm < 直径和 4.00 mm)。
         故凡本组是圈号, 候选位还须与已排圈号满足: 圆心距 >= 半径和 + 余量。 */
      const bgR = Math.max(bg.w, bg.h) / 2;              // 组内最大圈半径
      const bgCircleFree = (cx, cy) => !planTexts.some(q => {
        if (!q.lbl || !q.badgeR) return false;
        const d = Math.hypot(q.cx - cx, q.cy - cy);
        return d < (bgR + q.badgeR) - 0.05;
      });
      const inCands = [];
      {
        const cx0 = X + W / 2, cy0 = Y + H / 2;
        [0, 3.8, -3.8, 8.0, -8.0, 12.2, -12.2].forEach(dy => inCands.push({ cx: cx0, cy: cy0 + dy }));
        inCands.push({ cx: X + bg.w / 2 + 0.4, cy: Y + bg.h / 2 + 0.4 });
        inCands.push({ cx: X + W - bg.w / 2 - 0.4, cy: Y + bg.h / 2 + 0.4 });
        inCands.push({ cx: X + bg.w / 2 + 0.4, cy: Y + H - bg.h / 2 - 0.4 });
        inCands.push({ cx: X + W - bg.w / 2 - 0.4, cy: Y + H - bg.h / 2 - 0.4 });
      }
      let lab = null;
      for (const cd of inCands) {
        const b = bgBox(cd.cx, cd.cy);
        if (!fits(b.x0, b.x1, b.y0, b.y1)) continue;
        if (cogHit(b.x0, b.x1, b.y0, b.y1)) continue;
        if (markHit(b.x0, b.x1, b.y0, b.y1)) continue;   // 避开局部放大区索引圈
        if (!bgFree(b)) continue;
        if (!bgCircleFree(cd.cx, cd.cy)) continue;        // 圈与圈不许叠压
        lab = { kind: 'in', cd, box: b };
        break;
      }
      if (!lab) {
        // 盒外引出: 优先零冲突, 其次少压箱体
        let best = null;
        for (const cd of leaderCands(X, Y, W, H, bg)) {
          const b = bgBox(cd.cx, cd.cy);
          if (b.x0 < planX + 0.4 || b.x1 > planX + planW - 0.4) continue;
          if (b.y0 < planBot + 0.4 || b.y1 > planTop - 0.4) continue;
          if (cogHit(b.x0, b.x1, b.y0, b.y1)) continue;
          if (markHit(b.x0, b.x1, b.y0, b.y1)) continue;   // 避开局部放大区索引圈
          if (!bgCircleFree(cd.cx, cd.cy)) continue;        // 圈与圈不许叠压
          const conf = conflictArea(b.x0, b.x1, b.y0, b.y1, BADGE_GAP);
          const over = cargoOverlapArea(b);
          const sc = conf * 1000 + over;
          if (!best || sc < best.sc) best = { kind: 'lead', cd, box: b, conf, over, sc };
          if (conf === 0 && over === 0) break;
        }
        if (best) { if (best.conf > 0) clashLabels.push(label); lab = best; }
      }
      if (!lab) {
        // 兜底: 圈号压在本件边线上(白底可读), 取冲突最小处 —— 丢号等于信息丢失
        const cxo = X + W / 2;
        const dys = [0, 2.6, -2.6, 5.2, -5.2, 7.8, -7.8];
        let cyo = Y + H / 2, cyoConf = Infinity;
        for (const dy of dys) {
          const b = bgBox(cxo, Y + H / 2 + dy);
          if (markHit(b.x0, b.x1, b.y0, b.y1)) continue;   // 兜底位也不能压住索引圈
          if (!bgCircleFree(cxo, Y + H / 2 + dy)) continue; // 兜底位也不能压住别的圈
          const conf = conflictArea(b.x0, b.x1, b.y0, b.y1, BADGE_GAP);
          if (conf < cyoConf) { cyoConf = conf; cyo = Y + H / 2 + dy; }
          if (conf === 0) break;
        }
        if (cyoConf > 0) clashLabels.push(label);
        lab = { kind: 'fb', cd: { cx: cxo, cy: cyo }, box: bgBox(cxo, cyo) };
        unlabeled.push({ label, x: cxo, y: cyo });
      }
      // 件号只定位、最后统一出图: 这样才能在全部件号定位后做一轮"冲突修复",
      // 把仍与邻号相压的件号挪到别的候选位 —— 逐个就地排版必然出现"后放的号把先放的号挤掉"。
      const rec = { kind: lab.kind, cd: lab.cd, box: lab.box, seg: lab.cd.seg || null,
                    X, Y, W, H, label, badges, halo: BADGE_GAP,
                    // 埋点: 该件框的 uid 与它拿到的序号 —— 供 check_coverage 核对覆盖率
                    uids: items.map(p => p.pkg.uid), seqs: seqs.slice() };
      labelRecs.push(rec);
      planTexts.push({ x0: lab.box.x0, x1: lab.box.x1, y0: lab.box.y0, y1: lab.box.y1, lbl: true, halo: BADGE_GAP, rec,
                        cx: lab.cd.cx, cy: lab.cd.cy, badgeR: bgR });
    });

    /* ---------- 剖切线 (与两个横断面图同位置) ----------
       细点划线贯穿柜宽, 上端带剖切符号与断面编号(①–① / ②–②), 编号与横断面图标题同名。
       画在货箱之后、圈号之前 —— 圈号压在剖切线上会看不清, 反过来不影响圈号。
       局部放大图不画: 那里没有横断面, 剖切线无处可指。 */
    if (!DETAIL) {
      const cuts = [{ id: '①–①', x: doorX }];
      if (hasSec2) cuts.push({ id: '②–②', x: bestx });
      const labW = textW('①–①', FS.dim), labH = mm(FS.dim) * 0.72;
      let prev = null;
      cuts.forEach(sc => {
        const px = planX + sc.x * S;
        if (px < planX + 0.6 || px > planX + planW - 0.6) return;
        O.push(line({ x1: px, y1: planBot, x2: px, y2: planTop + 2.4, a: { sw: 0.35, ls: '5 1.4 1 1.4' } }));
        // 剖切符号: 上端短粗横杠
        O.push(line({ x1: px - 1.7, y1: planTop + 2.4, x2: px + 1.7, y2: planTop + 2.4, a: { sw: 1.0 } }));
        // 断面编号: 与上一个编号太近就上移一行, 两个号不得压在一起
        let ly = planTop + 5.6;
        if (prev && Math.abs(px - prev.x) < labW + 1.0) ly = prev.y + labH + 2.4;
        O.push(text({ x: px, y: ly, s: sc.id, a: { size: FS.dim, weight: 'bold', anchor: 'middle', baseline: 'bottom', bbox: true, bboxW: 1.4 } }));
        prev = { x: px, y: ly };
      });
    }

    /* ============ 件号冲突修复 ============
       逐个就地排版时, 后放的号会把先放的号挤到冲突位。这里在全部件号定位后统一修一轮:
       冲突面积大的先挪, 逐个换候选位, 直到该号与所有其它文字都不相压。*/
    const conflictWithOthers = (rec, box) => {
      let t = 0;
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
        if (ix > 0 && iy > 0) t += ix * iy;
        /* 圈与圈的叠压必须单独算: 外接框对"横向并排的多个圈"不准确
           (框很宽但圈心其实分得很开), 而两个圈真的压住时外接框又不一定相交。
           判据: 圆心距 < 两者半径和 ⇒ 判为叠压。 */
        if (b.lbl && b.badgeR) {
          const rRec = Math.max(box.x1 - box.x0, box.y1 - box.y0) / 2;
          const d = Math.hypot(b.cx - (box.x0 + box.x1) / 2, b.cy - (box.y0 + box.y1) / 2);
          if (d < rRec + b.badgeR - 0.05) t += (rRec + b.badgeR - d) * 10;
        }
      }
      return t;
    };
    const applyMove = (rec, kind, cd, b, seg) => {
      rec.kind = kind; rec.cd = cd; rec.box = b; rec.seg = seg;
      const ent = planTexts.find(x => x.rec === rec);
      if (ent) {
        ent.x0 = b.x0; ent.x1 = b.x1; ent.y0 = b.y0; ent.y1 = b.y1;
        // 圆心/半径同步更新 —— 否则后续的"圈与圈圆心距"判定用的是旧位置
        ent.cx = cd.cx; ent.cy = cd.cy;
        ent.badgeR = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2;
      }
    };
    const tryMove = (rec) => {
      const g = badgeGroup(rec.badges);
      const boxOf = (cx, cy) => ({ x0: cx - g.w / 2, x1: cx + g.w / 2, y0: cy - g.h / 2, y1: cy + g.h / 2 });
      // 移动后同样不得与别的圈叠压(圆心距 >= 半径和)
      const rThis = Math.max(g.w, g.h) / 2;
      const circleFreeAt = (cx, cy) => !planTexts.some(q => {
        if (!q.lbl || !q.badgeR || q.rec === rec) return false;
        const d = Math.hypot(q.cx - cx, q.cy - cy);
        return d < (rThis + q.badgeR) - 0.05;
      });
      const cx0 = rec.X + rec.W / 2, cy0 = rec.Y + rec.H / 2;
      const ins = [
        { cx: cx0, cy: cy0 }, { cx: cx0, cy: cy0 + 3.8 }, { cx: cx0, cy: cy0 - 3.8 },
        { cx: cx0, cy: cy0 + 8.0 }, { cx: cx0, cy: cy0 - 8.0 },
        { cx: cx0, cy: cy0 + 12.2 }, { cx: cx0, cy: cy0 - 12.2 },
        { cx: rec.X + g.w / 2 + 0.4, cy: rec.Y + g.h / 2 + 0.4 },
        { cx: rec.X + rec.W - g.w / 2 - 0.4, cy: rec.Y + g.h / 2 + 0.4 },
        { cx: rec.X + g.w / 2 + 0.4, cy: rec.Y + rec.H - g.h / 2 - 0.4 },
        { cx: rec.X + rec.W - g.w / 2 - 0.4, cy: rec.Y + rec.H - g.h / 2 - 0.4 }
      ];
      // 两轮: 第一轮不压任何箱体; 实在无位才允许压箱体(靠引出线 + 归属圈号区分是哪件的号)
      for (const allowCargo of [false, true]) {
        for (const cd of ins) {
          const b = boxOf(cd.cx, cd.cy);
          if (!(b.x0 >= rec.X + 0.2 && b.x1 <= rec.X + rec.W - 0.2 &&
                b.y0 >= rec.Y + 0.2 && b.y1 <= rec.Y + rec.H - 0.2)) continue;
          if (cogHit(b.x0, b.x1, b.y0, b.y1)) continue;
          if (markHit(b.x0, b.x1, b.y0, b.y1)) continue;
          if (!circleFreeAt(cd.cx, cd.cy)) continue;
          if (conflictWithOthers(rec, b) > 0) continue;
          applyMove(rec, 'in', cd, b, null);
          return true;
        }
        for (const cd of leaderCands(rec.X, rec.Y, rec.W, rec.H, g)) {
          const b = boxOf(cd.cx, cd.cy);
          if (b.x0 < planX + 0.4 || b.x1 > planX + planW - 0.4) continue;
          if (b.y0 < planBot + 0.4 || b.y1 > planTop - 0.4) continue;
          if (cogHit(b.x0, b.x1, b.y0, b.y1)) continue;
          if (markHit(b.x0, b.x1, b.y0, b.y1)) continue;
          if (!circleFreeAt(cd.cx, cd.cy)) continue;
          if (!allowCargo && cargoOverlapArea(b) > 0) continue;
          if (conflictWithOthers(rec, b) > 0) continue;
          applyMove(rec, 'lead', cd, b, cd.seg);
          return true;
        }
      }
      return false;
    };
    // 冲突面积大的先挪, 避免先挪的又把别人挤到冲突位
    const conflicted = labelRecs.map(r => ({ r, c: conflictWithOthers(r, r.box) }))
      .filter(o => o.c > 0).sort((a, b) => b.c - a.c);
    let moved = 0;
    conflicted.forEach(o => { if (tryMove(o.r)) moved++; });
    // 第一轮修完仍叠压的, 再修一轮: 第一轮挪动会改变彼此的位置关系,
    // 修好的号可能又把别的号挤到叠压位(实测 vTiny_A-1: 一轮后仍叠压 5 对)。
    for (let pass = 0; pass < 3; pass++) {
      const again = labelRecs.map(r => ({ r, c: conflictWithOthers(r, r.box) }))
        .filter(o => o.c > 0).sort((a, b) => b.c - a.c);
      if (!again.length) break;
      let fixed = 0;
      again.forEach(o => { if (tryMove(o.r)) fixed++; });
      if (!fixed) break;
    }
    // 挪不动的记入说明栏(件号不丢, 只是局部叠压)
    clashLabels.length = 0;
    labelRecs.forEach(r => { if (conflictWithOthers(r, r.box) > 0) clashLabels.push(r.label); });

    /* ============ 件号统一出图(放在所有箱体之后, 保证号不被后画的箱体盖住) ============ */
    labelRecs.forEach(rec => {
      // 引出线: 件框边 → 45° 斜线 → 水平段(乐高说明书式)
      if (rec.seg) {
        for (let i = 0; i < rec.seg.length - 1; i++) {
          const a = rec.seg[i], b = rec.seg[i + 1];
          O.push(line({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], a: { stroke: '#000', sw: 0.4 } }));
        }
      }
      drawBadges(O, rec.badges, rec.cd.cx, rec.cd.cy, rec.kind !== 'in');
      // 埋点: 记录"这个件框拿到了号" —— 覆盖率门槛的数据源
      (meta.labelCover || (meta.labelCover = [])).push({
        uids: rec.uids, seqs: rec.seqs, kind: rec.kind
      });
    });


    // 合成重心 (十字圆标): 配载图须标出偏载位置
    // (局部放大图不画: 那是局部区域的质心, 对配载判断无意义)
    if (tw > 0 && cogPt) {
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
        { x: gx - 5.4, y: gy + 3.8, anchor: 'end' },
        { x: gx + 9.2, y: gy, anchor: 'start' },
        { x: gx - 9.2, y: gy, anchor: 'end' },
        { x: gx, y: gy - 9.2, anchor: 'middle' },
        { x: gx, y: gy + 9.2, anchor: 'middle' },
        { x: gx + 9.2, y: gy - 6.2, anchor: 'start' },
        { x: gx + 9.2, y: gy + 6.2, anchor: 'start' },
        { x: gx - 9.2, y: gy - 6.2, anchor: 'end' },
        { x: gx - 9.2, y: gy + 6.2, anchor: 'end' }
      ];
      let gp = null;
      for (const c of gcands) {
        const [x0, x1] = anchorBox(c.x, gw, c.anchor);
        const y0 = c.y - gh, y1 = c.y + gh;
        if (x0 < planX + 0.4 || x1 > planX + planW - 0.4) continue;
        if (y0 < planBot + 0.4 || y1 > planTop - 0.4) continue;
        // 按「字形 + 白描边」的实际占位判定(与 check_overlap.py 同口径)
        if (planTexts.some(b => lblHit(x0, x1, y0, y1, b, 1.7))) continue;
        // 也要避开局部放大区的索引圈(实测 vTiny_A-2: 「重心」压住索引圈「D」)
        if (markHit(x0, x1, y0, y1)) continue;
        gp = c; break;
      }
      // 无处安放时**不画文字** —— 旧版兜底硬塞到第一个候选位, 必然压住件号。
      // 十字圆标仍在, 且说明栏第 2 条已给出偏心数值, 信息不丢。
      if (gp) O.push(text({ x: gp.x, y: gp.y, s: gl,
        a: { size: FS.name, weight: 'bold', anchor: gp.anchor, baseline: 'center',
             fill: '#8b0000', bbox: true, bboxW: 1.7 } }));
    }

    // 柜门端标记 (x=0 在左, 标于柜体上方净空, 避开左侧尺寸链)
    O.push(poly([[planX + 0.6, planTop + 5.0], [planX + 3.0, planTop + 5.0], [planX + 1.8, planTop + 2.2]], { fill: '#8b0000' }));
    O.push(text({ x: planX + 4.2, y: planTop + 3.6, s: T.head,
      a: { size: FS.dim, weight: 'bold', anchor: 'start', baseline: 'center', fill: '#8b0000', bbox: true, bboxW: 1.4 } }));

    /* ---------- 坐标原点与坐标轴 (柜门端) ----------
       X 自柜门端(x=0)起算、指向柜尾(俯视图向右); Y 自俯视图下侧壁起算、指向柜宽一侧(向上)。
       原点符号(小圆十字)画在柜体左下角**外侧**的空白处, 再用一条细点线连到柜体内壁交点 (0,0) ——
       这样既不压件框线, 也不压圈号(两个都还在图面上, 读图的人一眼能对上是哪一点)。 */
    if (!DETAIL) {
      const ox = planX - 6.0, oy = planBot - 14.0;
      O.push(circle({ x: ox, y: oy, r: 1.15, a: { stroke: '#000', sw: 0.4 } }));
      O.push(line({ x1: ox - 1.9, y1: oy, x2: ox + 1.9, y2: oy, a: { sw: 0.3 } }));
      O.push(line({ x1: ox, y1: oy - 1.9, x2: ox, y2: oy + 1.9, a: { sw: 0.3 } }));
      // 引线: 原点符号 → 柜体内壁交点 (x=0, y=0)
      O.push(line({ x1: ox + 0.82, y1: oy + 0.82, x2: planX, y2: planBot, a: { sw: 0.25, ls: '1.4 0.9' } }));
      // +X 箭头: 沿柜长方向指向柜尾
      const axX = planX + 2.2;
      O.push(line({ x1: ox + 1.6, y1: oy, x2: axX, y2: oy, a: { sw: 0.4 } }));
      O.push(poly([[axX, oy], [axX - 1.7, oy + 0.8], [axX - 1.7, oy - 0.8]], { fill: '#000' }));
      O.push(text({ x: axX + 1.0, y: oy, s: '+X', a: { size: FS.dim, weight: 'bold', anchor: 'start', baseline: 'center', bbox: true, bboxW: 1.4 } }));
      // +Y 箭头: 指向柜宽一侧(俯视图上方)
      const ayY = planBot - 9.8;
      O.push(line({ x1: ox, y1: oy + 1.6, x2: ox, y2: ayY, a: { sw: 0.4 } }));
      O.push(poly([[ox, ayY], [ox - 0.8, ayY - 1.7], [ox + 0.8, ayY - 1.7]], { fill: '#000' }));
      O.push(text({ x: ox - 1.4, y: ayY, s: '+Y', a: { size: FS.dim, weight: 'bold', anchor: 'end', baseline: 'center', bbox: true, bboxW: 1.4 } }));
    }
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

    // 局部放大区标记 (GB/T 14689 索引式分区): 粗虚线框 + 圈字母
    if (!DETAIL && zones.length) {
      zones.forEach(z => {
        const ZX = planX + z.x0 * S, ZY = planBot + z.y0 * S;
        const ZW = Math.max(1.2, (z.x1 - z.x0) * S), ZH = Math.max(1.2, (z.y1 - z.y0) * S);
        O.push(rect({ x: ZX, y: ZY, w: ZW, h: ZH, a: { stroke: '#000', sw: 0.85, ls: '3.2 1.8' } }));
        const mr = 3.3, mx = ZX + mr + 0.5, my = ZY + ZH - mr - 0.5;
        O.push(circle({ x: mx, y: my, r: mr, a: { fill: '#fff', stroke: '#000', sw: 0.6 } }));
        O.push(text({ x: mx, y: my, s: z.id,
          a: { size: 9, weight: 'bold', anchor: 'middle', baseline: 'center' } }));
      });
    }

    // 局部放大图: 不画纵剖面 / 横断面 / 图例 —— 那三块是整柜尺度的内容,
    // 放到局部放大图上既没有意义, 又会把放大区挤小。
    if (!DETAIL) {
    /* ================= 纵剖面图 ================= */
    const secTop = planBot - SEC_DIMS;
    const secH = CH * S, secBot = secTop - secH;
    O.push(rect({ x: planX, y: secBot, w: planW, h: secH, a: { stroke: '#000', sw: 1.1 } }));
    const grp = {};
    plan.forEach(p => { const k = f(p.x, 1) + '_' + f(p.l, 1); (grp[k] = grp[k] || []).push(p); });
    // 两遍绘制: 先画所有箱体轮廓, 再统一画标注, 避免后画的箱体盖住前面箱体的字
    const secPlaced = [];
    const secCands = [];
    const secBars = [];                       // 所有箱体的上下边线 {z, top, gi, x0, x1}
    const secVLines = [{ x: planX, gi: -1 }, { x: planX + planW, gi: -1 }]; // 箱体竖线 + 柜体轮廓
    const secBoxes = [];                      // 各箱体在剖面上的框 {X, Z, W, H, gi, area}
    Object.values(grp).forEach((items, gi) => {
      const gx = items[0].x, gl = items[0].l;
      const z0 = Math.min(...items.map(p => p.z));
      const h0 = Math.max(...items.map(p => p.z + p.h)) - z0;
      const X = planX + gx * S, Z = secBot + z0 * S, W = gl * S, H = h0 * S;
      hatchedBox(O, X, Z, W, H, hatchOf(items[0].pkg), 'cx');
      if (items.length > 1) O.push(rect({ x: X, y: Z, w: W, h: H, a: { stroke: '#000', sw: 0.8, cls: 'cx' } }));
      secBars.push({ z: Z, top: Z + H, gi });
      secVLines.push({ x: X, gi }, { x: X + W, gi });
      secBoxes.push({ X, Z, W, H, gi, area: W * H });
      /* 序号: 该投影组内**实际出现**的种类都标出来, 不只标"代表件"。
         纵剖面里一格 = 同 x 同长度的一组件(沿宽度方向投影后叠在一起),
         若只取"全局代表件", 代表件恰好落在别组时, 这一格就一个号都没有 ——
         图上出现大片无号箱体。改为取组内实际出现的种类, 每个可见箱格都有号。 */
      const seqs = [...new Set(items.map(seqOf))].sort((a, b) => a - b);
      const badges = badgeOf(seqs);
      const bgS = badgeGroup(badges);
      if (seqs.length && bgS.w <= W - 1.0 && bgS.h <= H - 1.0)
        secCands.push({ kind: 'label', cx: X + W / 2, cy: Z + H / 2, badges, bg: bgS, X, W, Z, H, own: gi, bold: true });
    });
    /* 统一排标注:
       ① 不得越出本箱体(白描边也须留在箱体内)
       ② 不得与已排标注重叠 —— 按「字形 + 白描边光晕」实际占位判定(与 check_overlap.py 同口径)
       ③ 尽量不压箱体边线 —— 纵剖面里不同横向位置的箱体会投影重叠, 别的箱体的竖边线
          常正好落在本箱体中心, 故候选位加横向偏移; 边线碰撞按光晕外扩后计算,
          并跳过自身箱体的边线; 实在避不开时保件号(轻微压线优于丢件号)。 */
    /* 圈号互斥必须按**圆的外接框**判, 不能按字形宽高:
       2 位圈号的数字字形宽只有约 2.3 mm, 但圈径 4.5 mm ——
       按字形判"不重叠"的两个号, 圈却实打实压在一起 (实测 vTiny_A-1 圈圈叠压 11 对)。
       圈号组是横向并排的多个圆, 故互斥判定一律取**最大圆半径**作各向同性半径:
       任一方向上两个组的中心距 >= 各自最大半径之和, 才算不叠压。 */
    const secHits = (x, y, w, hh, m) => {
      const r1 = Math.max(w, hh * 2) / 2;
      return secPlaced.some(q => {
        const r2 = Math.max(q.w, q.hh * 2) / 2;
        const hx = r1 + m + r2 + q.m;
        const hy = r1 + m + r2 + q.m;
        return Math.abs(q.x - x) < hx && Math.abs(q.y - y) < hy;
      });
    };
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
      const isLbl = c.kind === 'label';
      const hh = isLbl ? c.bg.h / 2 : mm(c.sz) / 2;
      const w = isLbl ? c.bg.w : textW(c.s, c.sz);
      const m = isLbl ? 0.15 : 1.7 / 2;                      // 圈号自带白底, 品名仍加白描边
      const offsY = c.kind === 'label' ? [0, 3.0, -3.0, 6.0, -6.0, 9.0, -9.0]
                                      : [4.2, -4.2, 7.6, -7.6, 11.0, -11.0];
      const offsX = [0, 2.6, -2.6, 5.2, -5.2, 7.8, -7.8, 10.4, -10.4];
      /* 圈号不得落在**别的**箱体框里: 纵剖面是投影, 同起点不同长度的箱体框线交错,
         大箱里套着小箱时, 大箱的号若正好落在小箱框内, 读者无从判断这个号属于谁
         (实测 x150tiny_A-2: 圈径 5.4mm 的号落进短边 4.44mm 的小框里)。
         故候选位要求: 与任何**更小**的其它箱体框都不相交。 */
      const inSmallerBox = (x, y, w, hh, own) => {
        const ownBox = secBoxes.find(b => b.gi === own);
        for (const b of secBoxes) {
          if (b.gi === own) continue;
          if (ownBox && b.area >= ownBox.area) continue;      // 只挡更小的框
          if (x + w / 2 > b.X + 0.05 && b.X + b.W > x - w / 2 + 0.05 &&
              y + hh > b.Z + 0.05 && b.Z + b.H > y - hh + 0.05) return true;
        }
        return false;
      };
      const gather = (pad) => {
        const out = [];
        for (const oy of offsY) for (const ox of offsX) {
          const xx = c.cx + ox, yy = c.cy + oy;
          if (yy - hh - pad < c.Z || yy + hh + pad > c.Z + c.H) continue;
          if (xx - w / 2 - pad < c.X || xx + w / 2 + pad > c.X + c.W) continue;
          if (secHits(xx, yy, w, hh, m)) continue;
          if (isLbl && inSmallerBox(xx, yy, w, hh, c.own)) continue;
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
      secPlaced.push({ x: p.xx, y: p.yy, w, hh, m });
      if (isLbl) drawBadges(O, c.badges, p.xx, p.yy, false, 'sec');
      else O.push(text({ x: p.xx, y: p.yy, s: c.s,
        a: { size: c.sz, anchor: 'middle', baseline: 'center', bbox: true, bboxW: 1.7 } }));
    });
    /* 纵剖面不标品名 —— 该视图沿宽度方向投影, 不同宽度位置的件在图上必然叠压
       (同一 x 起点、不同长度的件框线完全交错), 品名无法可靠归属到某一件:
       按本组箱体长度截断时实测 24~27mm 宽的文字会横跨到 11~16mm 宽的邻箱上,
       读者会误判归属; 而投影里几乎不存在不被框线切过的空档。
       按工程惯例, 剖面图只标序号(件号), 品名由俯视图与「装柜明细表」承担。 */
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
      // 局部放大区里的件在断面上也只有几毫米见方, 圈号必然叠压 —— 该区只画剖面盒、不标号
      // 同样按 uid 成员判定(与俯视图一致), 不能用几何包围盒:
      // 放大区框罩住的其它件并不在放大图上, 按几何判定会让它们在断面上也丢号。
      const inZoneItem = p => inZoneUid(p);
      const items = plan.filter(p => p.x - 1e-6 <= xsec && xsec <= p.x + p.l + 1e-6);
      const bot = oy3 - secH;
      O.push(rect({ x: xs, y: bot, w: secW, h: secH, a: { stroke: '#000', sw: 1.1 } }));
      /* 断面标题行(先算, 后面高度标注要给它让位): 断面框很窄时(平板车 17.5m 断面仅 40mm 宽)
         一行标题会顶到图框线, 故超宽就拆成两行("①–①  横断面图" / "货物块首断面 x=…")。
         标题里带 \n 的按行排(断面编号与俯视图剖切线同名), 装不下的行再截断。 */
      const tlh = mm(FS.secTitle) * 1.35 + 1.9;   // 行距要容得下白描边光晕(1.8mm)
      const titleLines = (() => {
        const avail = Math.min(secW, L.frameR - xs) - 1.0;
        const raw = String(title).split('\n');
        if (raw.length > 1) return raw.map(t => textWa(t, FS.secTitle) <= avail ? t : ellipsize(t, avail, FS.secTitle));
        if (textWa(title, FS.secTitle) <= avail) return [title];
        const sp = title.indexOf('  ');
        if (sp > 0) {
          const a = title.slice(0, sp), b = title.slice(sp).trim();
          if (textWa(a, FS.secTitle) <= avail && textWa(b, FS.secTitle) <= avail) return [a, b];
        }
        return [ellipsize(title, avail, FS.secTitle)];
      })();
      const titleBot = oy3 - 4.6 - (titleLines.length - 1) * tlh;   // 标题块下沿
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
      /* 断面是沿柜长方向的投影: 处在不同 x 的件会投到同一个 (y,z) 位置, 框线互相叠压。
         件内圈号若同时落在**另一个**件的框里, 读者无法判断这个号属于谁 —— 白底圆还会
         盖掉那件的框线。故件内圈号必须只落在本件框内, 不许压到任何别的件框。 */
      const secRects = items.map(q => ({
        x: xs + q.y * S, y: bot + q.z * S, w: q.w * S, h: q.h * S, uid: q.pkg.uid
      }));
      const hitsOtherBox = (b, uid) => secRects.some(r => r.uid !== uid &&
        b.x1 > r.x + 0.05 && r.x + r.w > b.x0 + 0.05 &&
        b.y1 > r.y + 0.05 && r.y + r.h > b.y0 + 0.05);
      /* 断面上每个**可见箱格**都要有号。
         断面是 x 向切片: 同一 (y,z) 位置的件在图上完全重合, 那只需标一次;
         但不同 (y,z) 位置的同种件各自是一个可见箱格, 也都要标出来 ——
         早期只标"全局代表件", 于是断面上大片箱格无号。
         故按 (y,z,w,h) 去重: 每个可见箱格标一次, 同种件在不同位置重复标同一号。 */
      const seenCell = new Set();
      items.forEach(p => {
        const X = xs + p.y * S, Z = bot + p.z * S, W = p.w * S, H = p.h * S;
        hatchedBox(O, X, Z, W, H, hatchOf(p.pkg), 'cx');
        const cellKey = [f(p.y, 1), f(p.z, 1), f(p.w, 1), f(p.h, 1)].join('_');
        if (seenCell.has(cellKey)) return;               // 与前面某件完全重合 → 不重复标
        seenCell.add(cellKey);
        if (inZoneItem(p)) return;                      // 放大区的件: 圈号在放大图上标
        const badges = badgeOf([seqOf(p)]);
        const g = badgeGroup(badges);
        let drawn = false;
        // ① 件内圈号(与邻件圈号横向重叠时改用引出)
        //    只查横向是不够的: 断面里两个高度不同的件, 其件内号在垂直方向会压上
        //    (实测「13」与「16」圈心相距 3.35 mm < 圈径 4.5 mm), 故再查二维占位。
        if (g.w <= W - 1.0 && g.h <= H - 1.0) {
          const cx0 = X + W / 2;
          const bb0 = { x0: cx0 - g.w / 2, x1: cx0 + g.w / 2,
                        y0: Z + H / 2 - g.h / 2, y1: Z + H / 2 + g.h / 2 };
          if (!xLabels.some(q => Math.abs(q.cx - cx0) < (q.w + g.w) / 2 + 0.6) &&
              !boxHit(bb0) && !hitsOtherBox(bb0, p.pkg.uid)) {
            drawBadges(O, badges, cx0, Z + H / 2, false, 'sec');
            xLabels.push({ cx: cx0, w: g.w });
            pushBox(cx0, Z + H / 2, g.w, g.h, 0.2);
            drawn = true;
          }
        }
        // ② 引出到件顶之上: 45° 斜线 + 水平段 + 圈号(乐高说明书式)
        if (!drawn) {
          for (const side of [1, -1]) {
            const L = 2.2, S = 1.6;
            const ax = X + W / 2, ay = Z + H;
            const ex = ax + side * L, ey = ay + L;
            const hx = ex + side * S;
            const cx = side < 0 ? hx - g.w / 2 : hx + g.w / 2;
            const cy = ey;
            if (cy + g.h / 2 > oy3 - 3.0) continue;
            // 圈号不得越出断面图轮廓(否则会跑到图框外或压到旁边的说明栏)
            if (cx - g.w / 2 < xs + 0.4 || cx + g.w / 2 > xs + secW - 0.4) continue;
            if (outLabels.some(q => Math.abs(q.cx - cx) < (q.w + g.w) / 2 + 0.6)) continue;
            const bb = { x0: cx - g.w / 2, x1: cx + g.w / 2, y0: cy - g.h / 2, y1: cy + g.h / 2 };
            if (boxHit(bb)) continue;
            O.push(line({ x1: ax, y1: ay, x2: ex, y2: ey, a: { stroke: '#000', sw: 0.35 } }));
            O.push(line({ x1: ex, y1: ey, x2: hx, y2: ey, a: { stroke: '#000', sw: 0.35 } }));
            drawBadges(O, badges, cx, cy, true, 'sec');
            outLabels.push({ cx, w: g.w });
            pushBox(cx, cy, g.w, g.h, 0.2);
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
          // 不得压到断面图标题(标题基线在 oy3-4.6; 标题两行时下沿更低)
          if (lineY + 1.2 > titleBot - 1.4) break;
          const ty = lineY + 1.2;                         // 文字基线(above=true → 基线在字底)
          const b = { x0: cx - hwid / 2 - 0.75, x1: cx + hwid / 2 + 0.75,
                      y0: ty - hh - 0.75, y1: ty + 0.75 };
          if (boxHit(b)) continue;
          dimH(O, X, X + W, lineY, hl, FS.name, null, true);
          pushBox(cx, ty - hh / 2, hwid, hh, 1.5);
          break;
        }
      });
      titleLines.forEach((ln, i) => {
        O.push(text({ x: xs + secW / 2, y: oy3 - 4.6 - i * tlh, s: ln,
          a: { size: FS.secTitle, weight: 'bold', anchor: 'middle', baseline: 'bottom', bbox: true, bboxW: 1.8 } }));
      });
      bands(items, 'y', 'w').forEach(b => dimV(O, bot + b.a * S, bot + b.b * S, xs - 4.2, String(f(b.b - b.a, 0)), FS.dim, null, true, true));
      dimV(O, bot, oy3, xs - 9.4, T.wide + ' ' + CW, FS.dim, xs - 4.2);
      dimH(O, xs, xs + secW, bot - 6.5, T.wide + ' ' + CW, FS.dim);
    }
    // 断面①/② 的位置已在俯视图之前算好(doorX / bestx) —— 俯视图上的剖切线与这里同源,
    // 不允许两处各算一套(否则剖切线会指错断面)。
    const cs1Top = L.viewTop;
    // 断面标题: 编号与俯视图剖切线同名(①–① / ②–②), x 值跟在编号后面 ——
    //   编号放在最前, x 值也放在同一行前半段: 标题超宽拆行时, 第一行仍带编号与 x,
    //   读图的人与自动检查都能一眼定位到这一断面。
    const cs1Title = '横断面图 ①–① (x=' + f(doorX, 0) + ')  货物块首断面';
    crossSection(doorX, cs1Top, cs1Title);
    const cs2Top = cs1Top - secH - 17.0;
    if (hasSec2) crossSection(bestx, cs2Top, '横断面图 ②–② (x=' + f(bestx, 0) + ')  最密断面');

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
      // 圈号 = 件号(白底黑圈 + 加粗数字); 引出线的含义见说明栏
      // (图例只占一行: 多一行会把下方「方案指标」挤到右侧尺寸文字上)
      O.push(circle({ x: lx + 2.0, y: lyy - 2.0, r: 1.75, a: { fill: '#fff', stroke: '#000', sw: 0.3 } }));
      O.push(text({ x: lx + 2.0, y: lyy - 2.0, s: '1',
        a: { size: 9, weight: 'bold', anchor: 'middle', baseline: 'center', cls: 'lg' } }));
      legendText(lyy, '圈号=序号');
      lyy -= 6.0;
      O.push(line({ x1: lx, y1: lyy, x2: lx + stripW - 2.0, y2: lyy, a: { sw: 0.35 } }));
      lyy -= 5.0;
      // 方案指标
      [
        `叠放 ${sStack} 件`,
        `长度利用 ${f(sUtilL, 1)}%`,
        `体积利用 ${f(sUtilV, 1)}%`,
        `重量利用 ${f(sUtilW, 1)}%`,
        `横偏 ${f(cogY - CW / 2, 0)} mm`,
        `纵偏 ${f(cogXOff, 0)} mm ${cogXOk ? '✓' : '✗'}`
      ].forEach(s => {
        // 必须截在图例列宽内: 这一列的右边就是横断面图的竖向尺寸标注,
        // 文字越界会压上去(实测「纵向偏心 -2436 mm ✗」压「柜内宽 2352」)。
        O.push(text({ x: lx, y: lyy - 1.4, s: ellipsize(s, stripW - 3.0, FS.legend),
          a: { size: FS.legend, baseline: 'center', fill: '#333' } }));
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

    }   // end of (!DETAIL): 纵剖面 / 横断面 / 图例

    /* ================= 装柜明细表 =================
       明细栏按 GB/T 10609.2 的「序号 / 名称 / 数量 / 备注」骨架组织:
       序号即图上圈号(按规格种类编), 数量填该种类的件数 —— 与 GB/T 4458.4
       「相同零、部件只编一个序号, 数量填明细栏」严格对应。 */
    const COLS = [
      { k: 'no', t: '序号', w: 10 },
      { k: 'name', t: '品名 / 规格', w: 56 },
      { k: 'pack', t: '包装', w: 12 },
      { k: 'size', t: '长×宽×高 (mm)', w: 26 },
      { k: 'qty', t: '数量', w: 11 },
      { k: 'gross', t: '单毛重 kg', w: 15 },
      { k: 'vol', t: '体积 m³', w: 13 },
      { k: 'pos', t: '首件起点 x/y/z', w: 30 }
    ];
    // 窄表(拆两块并排): 列宽按「占位文本实测宽度」倒推, 保证「起点 x/y/z」不被截断
    // 序号列必须放得下最长序号 —— 截断后既认不出是哪种, 又会溢出压到相邻品名列上。
    const NARROW = [
      { k: 'no', t: '序号', w: 10 },
      { k: 'name', t: '品名 / 规格', w: 34 },
      { k: 'size', t: '长×宽×高', w: 21 },
      { k: 'qty', t: '数量', w: 10 },
      { k: 'pos', t: '首件起点 x/y/z', w: 26 }
    ];
    // 明细表按序号(种类)排列, 每种一行 + 数量 —— 不再逐件一行
    const kinds = [];
    const kindRow = new Map();
    plan.forEach(p => {
      const k = KIND_KEY(p);
      let e = kindRow.get(k);
      if (!e) {
        e = { seq: seqOf(p), name: p.pkg.name || '', spec: p.pkg.spec || '', pack: packCn(p.pkg),
              l: p.l, w: p.w, h: p.h, gross: p.pkg.gross, cbm: p.pkg.cbm, qty: 0, first: p };
        kindRow.set(k, e); kinds.push(e);
      }
      e.qty++;
    });
    kinds.sort((a, b) => a.seq - b.seq);
    const rowsAll = kinds.map(e => ({
      no: String(e.seq),
      name: e.name + (e.spec ? ' ' + e.spec : ''),
      pack: e.pack,
      size: `${f(e.l, 0)}×${f(e.w, 0)}×${f(e.h, 0)}`,
      qty: String((meta.kindQty && meta.kindQty[e.seq]) != null ? meta.kindQty[e.seq] : e.qty),
      gross: f(e.gross, 0),
      vol: f(e.cbm * e.qty, 2),
      pos: `${f(e.first.x, 0)} / ${f(e.first.y, 0)} / ${f(e.first.z, 0)}`
    }));
    // 合计行: 品名列放长文本会顶到相邻列(实测压字), 改成短标签, 叠放数在标题栏与图例里已有。
    const totalRow = {
      no: '合计', name: `共 ${kindN} 种`, pack: '',
      size: `${T.occShort} ${f(used, 0)} / ${CL}`, qty: `${sCount} 件`,
      gross: f(gross, 0), vol: f(cbm, 2), pos: ''
    };

    const tblX = L.tableX, tblTop = L.tableTop, tblBot = L.tableBot;
    const availH = tblTop - tblBot;
    const availW = 250 - tblX;                      // 左侧表格区宽度 (说明区从 x=258 起)
    O.push(text({ x: tblX, y: L.tblTitleY,
      s: DETAIL ? (`局部放大图 ${DETAIL.id} ${T.tbl}`) : (`${meta.tag} ${T.tbl}`),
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
      const PAD = 2.6;                       // 单元格左右留白
      const SAFE = 1.03;                    // 度量与浏览器实际渲染之间的微差余量
      // 窄表列宽按「占位文本实测宽度」倒推, 而不是按比例缩放:
      //   序号 / 数量 / 起点 x-y-z → 一律给足, 截断了就认不出是哪种、几件、放在哪, 等于信息丢失;
      //   品名 / 长×宽×高 → 允许截断(全量数据在「明细表页」), 余量按需求分给这两列。
      // 窄表里「占用 8000/12032」放不下 → 该格留空, 占柜长在标题栏里写着, 不必重复挤一格。
      totalRow.size = '';
      const meas = (c, v) => textWa(String(v == null ? '' : v), fsTbl) * SAFE;
      const want = cols.map(c => {
        let m = meas(c, c.t);                       // 表头是粗体, 略放宽
        for (const r of rowsAll) m = Math.max(m, meas(c, r[c.k]));
        m = Math.max(m, meas(c, totalRow[c.k]));
        return m + PAD;
      });
      const iName = cols.findIndex(c => c.k === 'name');
      const iSize = cols.findIndex(c => c.k === 'size');
      const NAME_MIN = 14, SIZE_MIN = 13;           // 可截断两列的最低宽度(mm)
      const mustFixed = cols.reduce((s, c, i) => s + (c.k === 'name' || c.k === 'size' ? 0 : want[i]), 0);
      const rest = bw - mustFixed;                  // 可分配给品名列与尺寸列的宽度
      /* 分配原则(2026-12-05 改):
         「长×宽×高」只放 "1060×1280×700" 这种定长数字, 实际占位窄 ——
         旧版把两列的余量几乎全给了尺寸列, 于是品名列被压到 26 mm 截断成
         「EPE 缓冲材料 EPE-…」(实测截图即如此)。
         现在: 尺寸列只按「表头实测宽」给够, 余下的全给品名列(它是"这是哪种件"
         的唯一线索)。品名列仍可被截断(全量数据在明细表页), 但尽量显示完整。 */
      const sizeNeed = Math.max(SIZE_MIN, want[iSize]);
      let sizeW = Math.min(sizeNeed, Math.max(SIZE_MIN, rest - NAME_MIN));
      let nameW = rest - sizeW;
      if (nameW < NAME_MIN) { nameW = NAME_MIN; sizeW = Math.max(0, rest - NAME_MIN); }
      cols = cols.map((c, i) => {
        let w = want[i];
        if (c.k === 'name') w = nameW;
        else if (c.k === 'size') w = sizeW;
        return Object.assign({}, c, { w: f(w, 2) });
      });
    }
    if (blocks === 1) {
      // 单块宽表还有余量 → 按优先级分给三列:
      //   ①「起点 x/y/z」补足 —— 坐标被截断 = 现场定位信息丢失, 最严重;
      //   ②「长×宽×高」补足 —— 合计行的「占柜长 877 / 12032」也在这列,
      //     截成「占柜长 877 / 120…」会让人误读柜长;
      //   ③「品名 / 规格」拿最后的余量 —— 名称要尽量看得全, 但可被截断
      //     (全量名称在明细表页), 优先级低于前两者。
      const iname = cols.findIndex(c => c.k === 'name');
      const isize = cols.findIndex(c => c.k === 'size');
      const ip = cols.findIndex(c => c.k === 'pos');
      let slack = availW - cols.reduce((s, c) => s + c.w, 0);
      const grow = (idx, need) => {
        if (idx < 0 || slack <= 0) return;
        const add = Math.max(0, Math.min(need - cols[idx].w, slack));
        cols[idx].w = f(cols[idx].w + add, 2);
        slack -= add;
      };
      if (ip >= 0) {
        let need = 0;
        for (const r of rowsAll) need = Math.max(need, textWa(String(r.pos || ''), fsTbl) * 1.03);
        grow(ip, need + 2.6);
      }
      if (isize >= 0) {
        let need = 0;
        for (const r of rowsAll) need = Math.max(need, textWa(String(r.size || ''), fsTbl) * 1.03);
        need = Math.max(need, textWa(String(totalRow.size || ''), fsTbl) * 1.03);
        grow(isize, need + 2.6);
      }
      if (iname >= 0) {
        let need = 0;
        for (const r of rowsAll) need = Math.max(need, textWa(String(r.name || ''), fsTbl) * 1.03);
        grow(iname, need + 2.6);
      }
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
          //   序号/数量/毛重/体积 → 不截断(截了就认不出是哪种/几件/多重, 等于信息丢失);
          //     放不下说明列宽配错了, 由上方列宽表保证。
          const txt = (c.k === 'name' || c.k === 'size' || c.k === 'pos')
            ? ellipsize(val, maxW, fsTbl) : val;
          // 任何一列都不得越过本列右边界压到相邻列 —— 兜底: 超出则截断并加省略号
          const safe = (c.k === 'name' || c.k === 'size' || c.k === 'pos')
            ? txt : ellipsize(txt, maxW, fsTbl);
          // 空单元格不出空 <text>: 空标签是死输出, 还会让「图上有几个文字」的统计口径变脏
          if (safe !== '') O.push(text({ x: xs2[i] + 1.1, y: y - rowH / 2, s: safe,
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
      const rest = kindN - rowsAll.length;
      O.push(text({ x: tblX + availW, y: L.tblTitleY, s: `本图明细表未列全，余 ${rest} 种见「明细表页」`,
        a: { size: FS.tblMin, baseline: 'bottom', anchor: 'end', fill: '#666' } }));
    }

    /* ================= 说明 ================= */
    // 只写图面别处没有的事实: 尺寸/载重在标题栏没有 → 写; 毛重/堆高/叠放/占长/端部空档
    // 已在标题栏末行 → 不重复; 剖面线与虚线框在图例里 → 不重复; 顶部余量直接标在纵剖面上 → 不重复。
    const shortName = meta.vehShort || (meta.containerName || C.name || '40HQ');
    const notes = DETAIL ? [
      `局部放大图 ${DETAIL.id}：${shortName} 局部区域 x=${f(DETAIL.x0, 0)}~${f(DETAIL.x1, 0)} mm、y=${f(DETAIL.y0, 0)}~${f(DETAIL.y1, 0)} mm 的放大视图；本图比例 1:${scale}（主图 1:${DETAIL.baseScale || 45}，放大 ${f((DETAIL.baseScale || 45) / scale, 1)} 倍）。`,
      `本区共 ${plan.length} 件 / ${kindN} 种；圈内数字为序号，与主图及「明细表页」完全一致。`,
      `全柜的载重、毛重、体积、占用长度与合成重心见主图与「明细表页」，本图不重复标注。`,
      '本图为几何方案，不含绑扎强度、轴荷分配与重心稳定性验算，装车前须另行核算并按规定绑扎。'
    ] : [
      `1. ${shortName} 长×宽×高 ${CL}×${CW}×${CH} mm，载重 ${C.payload} kg；${T.gross} ${f(gross, 0)} kg。`,
      `2. 纵向合成重心偏中线 ${f(cogXOff, 0)} mm（容差 ±${f(cogBand, 0)} mm，${cogXOk ? '合格' : '超差'}）；横向偏心 ${f(cogY - CW / 2, 0)} mm。`,
      `3. 圈内数字为序号，按规格种类编号（GB/T 4458.4：规格相同的箱体只编一个序号，数量见明细表）；` +
      `同种箱体在图上重复标同一序号，明细栏「数量」为该序号的全柜件数，逐件起点坐标见明细表页坐标表；` +
      `圈号带引出线时，斜线加水平段指向所属件。`,
      // 坐标起算约定: 明细表直接给起点 x/y/z, 但 Y 从近侧还是远侧起算、Z 从底板还是货面起算,
      // 图上不写清楚, 现场照着装很容易把 Y 方向镜像一整条。
      `4. 坐标约定：X 自${T.head}内壁起算，Y 自俯视图下侧壁起算，Z 自载具底板起算；明细表起点坐标依此口径。`,
      '5. ' + T.tip,
      '6. 本图为几何方案，不含绑扎强度、轴荷分配与重心稳定性验算，装车前须另行核算并按规定绑扎。'
    ];
    // 纵向体积分布: 只对平板车(敞开车板)有意义, 集装箱是封闭箱, 纵向剖面不作为指标
    if (LP && !DETAIL) {
      notes.splice(3, 0,
        `纵向体积分布：货物块长 ${f(LP.span, 0)} mm 按 ${LP.K} 段等分，各段等效堆高 ` +
        `${f(LP.minH / 1000, 2)}~${f(LP.maxH / 1000, 2)} m，分布偏态 CV ${f(LP.cv, 2)}` +
        `（前半段占 ${f(LP.front * 100, 0)}%），大件高件沿车长分散。`);
    }
    // 小件区(局部放大图)的件号不在本图上标 —— 说明栏必须指向放大图, 否则现场找不到号
    if (!DETAIL && zones.length) {
      notes.splice(2, 0,
        `小件区 ${zones.map(z => z.id).join('、')} 的件框在 1:${scale} 下小于圈号尺寸, ` +
        `该区圈号改在局部放大图(另页)上标注, 其余各图件号不变。`);
    }
    // 单柜种类数超过图面可读上限时, 图上只标得出位置, 认不出号 —— 说明栏要讲清这件事。
    if (kindN > LABEL_READABLE_MAX) {
      notes.splice(3, 0,
        `本柜 ${kindN} 种 / ${plan.length} 件，种类数超过图面可读上限 ${LABEL_READABLE_MAX} 种；序号仅供定位，以明细表为准。`);
    }
    // 窄件序号放不下时用引出线引出(45° 斜线 + 水平段 + 圈号, 指向所属件)。
    // 少量序号实在无位可排时会压在**本件**边线上(白底可读), 这里说明一下, 免得被当成压线错误。
    if (unlabeled.length) {      notes.splice(3, 0, `序号 ${unlabeled.map(u => u.label).join('、')} 因件框过窄压在件框上（白底圈号可读）。`);
    }
    // 极端密集工况下个别序号与邻号局部叠压(已取冲突面积最小的位置), 说明一下免得被当成漏标。
    if (clashLabels.length) {
      notes.splice(3, 0, `箱体密集, 序号 ${clashLabels.slice(0, 12).join('、')}${clashLabels.length > 12 ? ' 等 ' + clashLabels.length + ' 种' : ''} 与邻号局部叠压, 详见明细表。`);
    }
    // 拆图时补一段说明: 讲清本图是全柜的哪一段, 否则各段数字对不上会被误当成矛盾。
    if (meta.seg && !DETAIL) {
      notes.splice(3, 0,
        `本图为 ${meta.tag} 柜第 ${meta.seg.i}/${meta.seg.n} 段（柜内 x=${f(meta.seg.x0, 0)}~${f(meta.seg.x1, 0)} mm），` +
        `本段 ${kindN} 种 / ${plan.length} 件；全柜 ${sKindN} 种 / ${sCount} 件，各段共同构成该柜完整装载。`);
    }
    // 局部放大图: 也要讲清它是哪一段的放大区, 否则多段时不知道 A 区属于哪一段。
    if (DETAIL && meta.seg) {
      notes.splice(3, 0,
        `本图为主图第 ${meta.seg.i}/${meta.seg.n} 段（柜内 x=${f(meta.seg.x0, 0)}~${f(meta.seg.x1, 0)} mm）小件区 ${DETAIL.id} 的局部放大图。`);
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
    // 局部放大图的标题栏不重复段号区间(说明栏已写清它属于哪一段), 只标第几段
    const segSuffix = meta.seg
      ? (meta.detailParent ? `  第 ${meta.seg.i}/${meta.seg.n} 段`
                           : `  ${meta.seg.i}/${meta.seg.n} 段 x=${f(meta.seg.x0, 0)}~${f(meta.seg.x1, 0)}`)
      : '';
    const titleTxt = ellipsize(`${meta.project || ''}  ${meta.tag} ${meta.vehTitle || '装载图'}${segSuffix}`,
      tbw - 4 - (pageTxt ? textW(pageTxt, FS.tbKey) + 5 : 0), FS.tbName);
    O.push(text({ x: tbx + 1.8, y: tby + 41.0, s: titleTxt,
      a: { size: FS.tbName, weight: 'bold', baseline: 'center' } }));
    if (pageTxt) O.push(text({ x: tbx + tbw - 1.8, y: tby + 41.0, s: pageTxt,
      a: { size: FS.tbKey, anchor: 'end', baseline: 'center' } }));
    const tbRows = [
      [[0, '比  例', '1:' + scale], [1, '日  期', meta.date || ''], [2, '编  制', meta.preparedBy || ''], [3, '货  号', meta.projectNo || '']],
      [[0, '图  号', meta.drawingNo || ''], [1, '审  核', meta.checkedBy || ''], [2, '体  积', f(sCbm, 2) + ' m³'], [3, T.id.replace('号', ' 号'), meta.tag]],
      [[0, '单  位', 'mm'], [1, '货  重', f(sGross, 0) + ' kg'], [2, '件  数', sCount + ' 件'], [3, '载重利用', f(sUtilW, 1) + '%']]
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
      [T.occ, f(sUsed, 0) + '/' + CL],
      [T.tail, f(sTailGap, 0) + ' mm'],
      ['叠  放', sStack === 0 ? '无(平铺)' : sStack + ' 件'],
      ['木箱堆高', sWood > 0 ? f(sWood, 0) + '/' + (cons.woodStackMax || 2500) : '无叠放']
    ];
    // 末行实测值: 值列起点紧跟字段名(旧版固定 left+19.5, 把 "10210/12032" 这类
    // 长值挤到列外被截成 "10210/120…")。改为按字段名实测宽度定起点,
    // 再按可用宽度逐档降字号(下限 7pt), 宁可小一号也不截断实测值。
    lastCells.forEach(([k, v], i) => {
      const left = COLX[i];
      const vx = left + Math.max(12.5, textW(k, FS.tbKey) + 2.2);
      const avail = COLX[i + 1] - vx - 1.0;
      let fs = FS.tbValBig;
      while (fs > 7 && textW(String(v), fs) > avail) fs -= 0.5;
      // 即便降到 7pt 仍放不下(极端长值), 也要截断, 否则会压到右侧列
      const s = (textW(String(v), fs) <= avail) ? String(v) : ellipsize(String(v), avail, fs);
      O.push(text({ x: left + 1.6, y: tby + 4.8, s: k, a: { size: FS.tbKey, baseline: 'center' } }));
      O.push(text({ x: vx, y: tby + 4.8, s, a: { size: fs, weight: 'bold', baseline: 'center' } }));
    });

    /* ================= 图名 ================= */
    O.push(text({ x: 30, y: 281, s: ellipsize(`${meta.project || ''}   ${meta.tag}  ${meta.vehTitle || '装载图'}${segSuffix}`, 350, FS.drawTitle),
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
  /* 明细表页分左右两表:
       左 = 明细栏(按规格种类, 与图纸圈号一致 —— GB/T 4458.4「相同件只编一个序号」);
       右 = 坐标表(逐件起点坐标) —— 图上每种只标一次号, 现场按坐标逐件就位靠的就是它。 */
  const KCOLS = [
    { t: '序号', w: 10, k: 'seq' },
    { t: '品名', w: 34, k: 'name' },
    { t: '规格', w: 20, k: 'spec' },
    { t: '包装', w: 10, k: 'pack' },
    { t: '长×宽×高 mm', w: 30, k: 'dim' },
    { t: '数量', w: 10, k: 'qty' },
    { t: '单重 kg', w: 13, k: 'gross' },   // 表头「单毛重 kg」放不进列宽会与右邻表头压字
    { t: '体积 m³', w: 12, k: 'cbm' }
  ];
  const ICOLS = [
    { t: '序号', w: 8, k: 'seq' },
    { t: '件序', w: 8, k: 'no' },
    { t: '件号', w: 18, k: 'pid' },
    { t: '起点X', w: 13, k: 'x' },
    { t: '起点Y', w: 11, k: 'y' },
    { t: '起点Z', w: 10, k: 'z' },
    { t: '摆放', w: 17, k: 'mode' }
  ];
  const TCOLS = KCOLS;                       // 兼容旧名
  const TCOL_SUM = KCOLS.reduce((s, c) => s + c.w, 0);   // 139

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
    const kinds = opt.kinds || [];
    const items = opt.items || [];
    const meta = opt.meta || {};
    /* 件号(柜号-圈号-同圈内件序, 形如 A-18-04): 只出现在明细表页/坐标 CSV/三维视图,
       工程图主视图不标(7pt 字号下限 + 零压字)。行数据自带 pid 就用它,
       否则按「柜号 + 序号 + 件序」拼 —— 柜号取 opt.tag / meta.tag,
       都没有时从页眉标题首词取(标题形如「A 柜 装柜明细表」)。 */
    const pidTag = (opt.tag || meta.tag ||
      (meta.title ? String(meta.title).trim().split(/\s+/)[0] : '')) || '';
    const cellVal = (c, r) => {
      if (c.k === 'pid') {
        if (r.pid != null && r.pid !== '') return String(r.pid);
        if (r.seq == null || r.no == null) return '';
        const ix = r.no < 10 ? '0' + r.no : String(r.no);
        return pidTag + '-' + r.seq + '-' + ix;
      }
      return r[c.k] == null ? '' : String(r[c.k]);
    };
    const TW = (opt.size && opt.size.w) || 210;
    const TH = (opt.size && opt.size.h) || 297;
    const TM = 12;                                   // 页边距
    const availW = TW - 2 * TM;
    // 左表(明细栏, 按规格种类) 62% 宽; 右表(坐标表, 逐件起点) 38% 宽
    const KW = availW * 0.62, GAP = 8;
    const IW = availW - KW - GAP;
    const kScale = Math.min(1, KW / TCOL_SUM);
    const iScale = Math.min(1, IW / ICOLS.reduce((s, c) => s + c.w, 0));
    const kX = []; let a1 = TM;
    KCOLS.forEach(c => { const w = c.w * kScale; kX.push(a1); a1 += w; });
    const KW2 = a1 - TM;
    const iX = []; let a2 = TM + KW + GAP;
    ICOLS.forEach(c => { const w = c.w * iScale; iX.push(a2); a2 += w; });
    const IW2 = a2 - (TM + KW + GAP);
    const perPage = tableRowsPerPage({ w: TW, h: TH });
    // 两表各自按 perPage 分页, 页数取大者 —— 左右并行推进, 不浪费版面
    const total = Math.max(1, Math.ceil(kinds.length / perPage), Math.ceil(items.length / perPage));
    const pages = [];
    for (let p = 0; p < total; p++) {
      const kSlice = kinds.slice(p * perPage, (p + 1) * perPage);
      const iSlice = items.slice(p * perPage, (p + 1) * perPage);
      const slice = kSlice;
      const O = [];
      /* 页眉 */
      O.push(t2(TM, TM + 4, meta.title || '装柜明细表', 14, { weight: 'bold' }));
      O.push(t2(TW - TM, TM + 4, meta.project || '', 10, { anchor: 'end', weight: 'bold' }));
      O.push(t2(TM, TM + 12.5, `载具 ${meta.vehName || ''}   货号 ${meta.projectNo || '—'}   日期 ${meta.date || ''}`,
        8.5, { fill: '#333' }));
      // 编号口径说明: "排列序"是表内行序, 不是装载顺序; 件号才是与图纸圈号一致的权威编号
      O.push(t2(TM, TM + 20.5, '序号与图纸圈号一致（按规格种类编号，GB/T 4458.4）；坐标表给出各件起点坐标；件号=柜号-圈号-件序，逐件唯一',
        7.5, { fill: '#666' }));
      // 页码: 本柜第 N/M 页 + 全册页序。
      // 一柜明细跨多页时, 各页页眉必须能区分 —— 否则分出来的页看起来完全一样。
      // meta.pageIndex/pageTotal 是"第几柜/共几柜"; 本页在柜内的分页由 p/total 给出。
      const inCab = `本柜第 ${p + 1} / ${total} 页`;
      const book = (meta.bookTotal ? `　全册第 ${(meta.bookIndex || 0) + p} / ${meta.bookTotal} 页` : '');
      O.push(t2(TW - TM, TM + 12.5, `${inCab}${book}`, 8.5, { anchor: 'end', fill: '#333' }));
      O.push(line2(TM, TM + 16.5, TW - TM, TM + 16.5, 0.8));

      /* 左表: 明细栏(按规格种类) */
      const top = TM + 20;
      O.push(t2(TM, top - 2, '明细栏（按规格种类）', 9, { weight: 'bold' }));
      O.push(rect2(TM, top, KW2, 6.5, 0.5, '#ededed'));
      KCOLS.forEach((c, i) => {
        O.push(t2(kX[i] + (c.w * kScale) / 2, top + 3.25, c.t, 7.5, { anchor: 'middle', weight: 'bold' }));
      });
      KCOLS.forEach((c, i) => {
        O.push(line2(kX[i], top, kX[i], top + 6.5 + kSlice.length * TROW, 0.25));
      });
      O.push(line2(TM + KW2, top, TM + KW2, top + 6.5 + kSlice.length * TROW, 0.25));
      /* 右表: 坐标表(逐件起点坐标) */
      const iTop = TM + 20;
      O.push(t2(TM + KW + GAP, iTop - 2, '坐标表（逐件起点 mm）', 9, { weight: 'bold' }));
      O.push(rect2(TM + KW + GAP, iTop, IW2, 6.5, 0.5, '#ededed'));
      ICOLS.forEach((c, i) => {
        O.push(t2(iX[i] + (c.w * iScale) / 2, iTop + 3.25, c.t, 7.5, { anchor: 'middle', weight: 'bold' }));
      });
      ICOLS.forEach((c, i) => {
        O.push(line2(iX[i], iTop, iX[i], iTop + 6.5 + iSlice.length * TROW, 0.25));
      });
      O.push(line2(TM + KW + GAP + IW2, iTop, TM + KW + GAP + IW2, iTop + 6.5 + iSlice.length * TROW, 0.25));

      /* 表体 */
      kSlice.forEach((r, ri) => {
        const y = top + 6.5 + ri * TROW;
        KCOLS.forEach((c, i) => {
          const v = cellVal(c, r);
          const left = (c.k === 'name' || c.k === 'spec');
          const w = c.w * kScale;
          O.push(t2(left ? kX[i] + 1 : kX[i] + w / 2, y + TROW / 2, v, 7.5,
            left ? { anchor: 'start' } : { anchor: 'middle' }));
        });
        O.push(line2(TM, y + TROW, TM + KW2, y + TROW, 0.25));
      });
      O.push(rect2(TM, top, KW2, 6.5 + kSlice.length * TROW, 0.5));
      iSlice.forEach((r, ri) => {
        const y = iTop + 6.5 + ri * TROW;
        ICOLS.forEach((c, i) => {
          const v = cellVal(c, r);
          const w = c.w * iScale;
          O.push(t2(iX[i] + w / 2, y + TROW / 2, v, 7.5, { anchor: 'middle' }));
        });
        O.push(line2(TM + KW + GAP, y + TROW, TM + KW + GAP + IW2, y + TROW, 0.25));
      });
      O.push(rect2(TM + KW + GAP, iTop, IW2, 6.5 + iSlice.length * TROW, 0.5));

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

  return { drawSheet, drawTableSheets, tableRowsPerPage, planSegments, countKinds, kindKeyOf, kindSeqMap, pieceIdMap,
           renderSheets, woodStackMaxOf, sheetCount, detectDetailZones, badgeDia, pickScale,
           PW, PH, FS, textW, wrapText, ellipsize };
});
