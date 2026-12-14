/* ============================================================================
 * 装箱求解器 solver.js —— 纯计算, 无任何 AI/网络依赖
 *
 * 计算内核 (2026-11-19 重写):
 *   ① 地面层用 MaxRects 二维装箱: 大件先占位, 小件自动填进大件旁边的空当,
 *      不会再像旧算法那样排成沿长度方向的一条长龙;
 *   ② 叠放只在地面确实放不下时才启用, 支撑/居中/重量/堆高约束在放置时当场拦截;
 *   ③ 货物块在宽度方向统一居中(可切换为贴壁) —— 居中规则只有一条, 不再时中时不中;
 *   ④ 方案比较: 载具数 → 叠放件数 → 分柜均衡 → 纵向重心 → 块内密度 → 横向占满 → 载重均衡。
 *   ⑤ 纵向平衡: 货物块保持紧凑(不人为拉开件间距离), 整体刚性平移使合成重心落在载具中线。
 *
 * 硬约束:
 *   - 高度方向固定(不得竖放); 长/宽可在水平面内互换(可关闭)
 *   - 仅"可叠放"包装类型参与叠放(默认仅木箱); 散货/铁托/铁架不叠放
 *   - 上层件毛重 <= 叠放重量上限(默认 100 kg)
 *   - 上层件底面必须完全落在下层件顶面内; 叠放时上层居中于下层
 *   - 木箱堆码总高 <= 木箱堆码限高(默认 2500 mm)
 *   - 每柜毛重 <= 载重上限
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.装箱Solver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ----------------------------- 常量与默认值 ----------------------------- */
  const CONTAINER_PRESETS = {
    '20GP标准':   { L: 5898,  W: 2340, H: 2393, payload: 28000 },
    '40GP标准':   { L: 12003, W: 2340, H: 2393, payload: 26000 },
    '40HQ高柜':   { L: 12032, W: 2352, H: 2698, payload: 26000 },
    '45HQ超高柜': { L: 13556, W: 2352, H: 2698, payload: 27000 }
  };

  /* 平板车(栏板半挂): L=车厢长, W=车厢宽, H=车板以上货物限高, payload=核定载重 */
  const FLATBED_PRESETS = {
    '13米平板':   { L: 13000, W: 2500, H: 3000, payload: 30000 },
    '17.5米平板': { L: 17500, W: 2500, H: 3000, payload: 30000 }
  };

  const PACK_TYPES = ['木箱', '铁托', '铁架', '纸箱', '散货', '其他'];

  /* 载具措辞(集装箱 / 平板车) —— 校验项名称随载具切换 */
  const VEH = {
    container: { high: '柜内高', inBox: '在柜内', loaded: '柜' },
    flatbed:  { high: '货物限高', inBox: '在车厢内', loaded: '车' }
  };

  const DEFAULT_CONS = {
    stackableTypes: ['木箱'],   // 允许参与叠放的包装类型
    stackWeightLimit: 100,      // 上层件毛重上限 kg (0 = 不限)
    woodStackMax: 2500,         // 木箱堆码总高上限 mm
    centerBlock: true,          // 货物块整体在宽度方向居中(true) / 贴壁(false)
    centerStack: true,          // 叠放上层居中于下层
    allowRotateY: true,         // 允许长/宽在水平面内互换
    allowTilt: false,           // 允许侧倒(高度方向不固定) —— 默认禁止
    maxContainers: 0,           // 柜数上限 (0 = 不限)
    cogBand: 0.10,             // 纵向重心容差带 (占载具长度的比例; 0 = 要求正中)
    boxTareDensity: 120         // 木箱自重系数 kg/m³ (散货自动打包用)
  };

  const EPS = 1e-6;
  const MAX_FREE = 64;          // 自由矩形表上限(控制最坏情况耗时)
  const DEFAULT_COG_BAND = 0.10; // 纵向重心默认容差带 (占载具长度的比例)

  /* ------------------------------ 工具函数 ------------------------------ */
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** 词典序比较: a < b 返回 true */
  function keyLt(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i] - EPS) return true;
      if (a[i] > b[i] + EPS) return false;
    }
    return false;
  }

  function overlaps(a, b) {                 // a,b = {x,y,z,l,w,h}
    return (a.x < b.x + b.l - EPS && b.x < a.x + a.l - EPS &&
            a.y < b.y + b.w - EPS && b.y < a.y + a.w - EPS &&
            a.z < b.z + b.h - EPS && b.z < a.z + a.h - EPS);
  }

  /**
   * 货物可用的摆放姿态。
   * 返回 [底面长, 底面宽, 该姿态下的高度, 是否长宽互换]。
   * 高度必须随姿态一起变 —— 侧倒(tilt)时高度取原尺寸的另外一维,
   * 否则会出现"原尺寸某一维凭空消失"的错误几何(旧版只返回底面两维, 高度恒为 pkg.h)。
   */
  function orientOf(pkg, cons) {
    const list = [[pkg.l, pkg.w, pkg.h, false]];
    if (cons.allowRotateY && pkg.l !== pkg.w) list.push([pkg.w, pkg.l, pkg.h, true]);
    if (cons.allowTilt) {
      // 侧倒: 底面两维取原 l/w/h 中的两维, 高度取剩下那一维
      list.push([pkg.l, pkg.h, pkg.w, 't1'], [pkg.h, pkg.l, pkg.w, 't2'],
                [pkg.w, pkg.h, pkg.l, 't3'], [pkg.h, pkg.w, pkg.l, 't4']);
    }
    return list;
  }

  /* --------------------------- 货物行 → 包装件 --------------------------- */
  /**
   * rows: 表单行数组。每行:
   *   {name, spec, packType, mode:'packed'|'loose',
   *    l,w,h, qty, unitGross, unitNet, perBox, gap, tare}
   * 返回包装件数组 (每个包装件一条记录)
   */
  function normalizeItems(rows, cons) {
    const out = [];
    // 被丢弃的录入行 —— 必须回传给界面显式列出。
    // 旧版在这里静默 continue, 导致"录入 20 行、错 2 行 → 只装 18 行 →
    // 校验清单仍全绿 → 现场少两件货", 现场事故就是从这条缝里出来的。
    const rejected = [];
    for (let ri = 0; ri < rows.length; ri++) {
      const r = rows[ri];
      const qty = Math.max(1, Math.round(+r.qty || 0));
      if (r.mode === 'loose') {
        const boxed = boxLoose(r, cons);
        if (!boxed.length) {
          rejected.push({ rowIndex: ri, name: r.name || '未命名', reason: '散货无法打包成任何一箱', qty });
          continue;
        }
        out.push(...boxed);
      } else {
        const l = +r.l, w = +r.w, h = +r.h;
        if (!(l > 0 && w > 0 && h > 0)) {
          rejected.push({ rowIndex: ri, name: r.name || '未命名', reason: '长宽高须为正数', qty });
          continue;
        }
        const gross = +r.unitGross;
        // 毛重必须是正数: 负毛重会让"总毛重 ≤ 载重上限"恒成立, 载重上限形同虚设
        if (!(gross > 0)) {
          rejected.push({ rowIndex: ri, name: r.name || '未命名', reason: '单毛重须大于 0', qty });
          continue;
        }
        const net = r.unitNet === '' || r.unitNet == null ? gross : Math.max(0, +r.unitNet || 0);
        for (let i = 0; i < qty; i++) {
          out.push({
            uid: out.length, name: r.name || '', spec: r.spec || '',
            packType: r.packType || '其他',
            l, w, h, gross, net,
            stackable: (cons.stackableTypes || []).indexOf(r.packType) >= 0,
            isLoose: false, pieces: 1
          });
        }
      }
    }
    out.forEach((p, i) => { p.uid = i; });
    // 挂在数组上, 老调用点(S.normalizeItems(...))拿到的仍是数组, 不破坏既有契约
    out.rejected = rejected;
    // 被丢弃的件数(按行展开): 校验清单要能看见"少装了多少"
    out.rejectedCount = rejected.reduce((s, r) => s + r.qty, 0);
    return out;
  }

  /**
   * 散货自动打包: 把 N 件散货按"每箱 M 件"装进木箱, 自动算外廓与毛重。
   *
   * 枚举 nx×ny×layers 三维摆法, 而不是只在一层里排。
   * 旧版只枚举单层 nx, ny/layers 由 M 反推, 于是:
   *   - 永远生成"扁平大板"式箱子(层数恒为 1), 一箱 10 件 1000×600×200 的泡沫
   *     被打成 2080×3140×260 的巨型平箱 —— 体积浪费, 装箱时还塞不进窄位;
   *   - 不校验箱外廓是否装得进载具, 可能算出比货还大的箱。
   * 现在: 三维枚举, 并要求箱外廓装得进载具内空; 在可行解里取体积最小、
   * 最大边最小(好堆好放)的那一种。
   */
  function boxLoose(r, cons) {
    const sl = +r.l, sw = +r.w, sh = +r.h;
    if (!(sl > 0 && sw > 0 && sh > 0)) return [];
    const qty = Math.max(1, Math.round(+r.qty || 0));
    const M = Math.max(1, Math.min(qty, Math.round(+r.perBox || qty)));
    const gap = r.gap === '' || r.gap == null ? 20 : Math.max(0, +r.gap);
    const tare = r.tare === '' || r.tare == null ? cons.boxTareDensity : Math.max(0, +r.tare);
    // 箱内货品的重量基数: 毛重用**单毛重**(含每件自己的小包装), 净重用单净重。
    //   旧版两处都用单净重, 于是每件的包装自重被整批漏掉 ——
    //   例: 450 件 × (0.2−0.18) = 9 kg 无声蒸发, 现场总重对不上。
    const unitGross = +r.unitGross > 0 ? +r.unitGross : (+r.unitNet || 0);
    const unitNet = +r.unitNet > 0 ? +r.unitNet : unitGross;
    // 载具内空 (用于校验箱外廓装得进); 未给出时按 40HQ 常规柜取
    const CL = (cons && cons.C && cons.C.L) || 12032;
    const CW = (cons && cons.C && cons.C.W) || 2352;
    const CH = (cons && cons.C && cons.C.H) || 2698;

    // 摆法枚举: 给定件数 count, 找装得进载具且体积最小的摆法
    function bestLayout(count) {
      let best = null, fallback = null;
      for (let nx = 1; nx <= Math.min(count, 32); nx++) {
        for (let ny = 1; ny <= Math.ceil(count / nx); ny++) {
          const layers = Math.ceil(count / (nx * ny));
          if (layers > 32) continue;
          const innerL = nx * (sl + gap), innerW = ny * (sw + gap), innerH = layers * (sh + gap);
          const outerL = innerL + 2 * gap, outerW = innerW + 2 * gap, outerH = innerH + 2 * gap;
          const vol = outerL * outerW * outerH;
          const cand = { vol, nx, ny, layers, outerL, outerW, outerH };
          // 同体积时取最大边更小的摆法(更好堆放)
          if (!fallback || vol < fallback.vol - 1e-6 ||
              (Math.abs(vol - fallback.vol) <= 1e-6 && Math.max(outerL, outerW, outerH) < Math.max(fallback.outerL, fallback.outerW, fallback.outerH))) {
            fallback = cand;
          }
          // 箱外廓必须装得进载具
          if (outerL > CL + EPS || outerW > CW + EPS || outerH > CH + EPS) continue;
          if (!best || vol < best.vol - 1e-6 ||
              (Math.abs(vol - best.vol) <= 1e-6 && Math.max(outerL, outerW, outerH) < Math.max(best.outerL, best.outerW, best.outerH))) {
            best = cand;
          }
        }
      }
      return best || fallback;
    }
    // 尾箱(最后不满的一箱)必须按**它自己的件数**重新摆一次外廓,
    // 不能沿用满箱的外廓: 否则尾箱的体积、自重、占位都按满箱算, 白占空间。
    // 例: 450 件 / 每箱 60 → 7 满箱 + 1 尾箱(30 件);
    // 尾箱若沿用满箱外廓, 体积与自重都按 60 件的箱算, 凭空多占一个满箱的位置。
    const boxCount = Math.ceil(qty / M);
    const full = bestLayout(M);
    if (!full) return [];
    const res = [];
    for (let b = 0; b < boxCount; b++) {
      const n = Math.min(M, qty - b * M);
      // 满箱用满箱摆法; 尾箱按自己的件数单独摆(摆不进载具就退回满箱摆法, 保证不丢货)
      const lay = (n === M) ? full : (bestLayout(n) || full);
      const boxVol = lay.outerL * lay.outerW * lay.outerH / 1e9;
      // 箱自重按**本箱**体积算(尾箱体积小 → 自重小), 不按满箱算
      const boxTare = boxVol * tare;
      res.push({
        uid: 0, name: r.name || '', spec: r.spec || '',
        packType: '散货', l: Math.round(lay.outerL), w: Math.round(lay.outerW),
        h: Math.round(lay.outerH),
        gross: +(n * unitGross + boxTare).toFixed(1),
        net: +(n * unitNet).toFixed(1),
        stackable: false, isLoose: true,
        // 本箱实际装了几件原始货品 —— 界面要区分「原始货品件数」与「装载单位数」
        pieces: n,
        note: `散货 ${n} 件/箱 (${lay.nx}×${lay.ny}×${lay.layers}层)` +
              (n < M ? ' · 尾箱' : '')
      });
    }
    return res;
  }

  /* ===================== 地面层二维装箱 (MaxRects) ===================== */
  /* 自由矩形: {x, y, l, w}  —— y=0 为近侧壁, y=W 为远侧壁 */

  function newFloor(L, W) { return [{ x: 0, y: 0, l: L, w: W }]; }

  /** 把自由矩形 f 被放置块 P 切开后的剩余块 (互不重叠, 覆盖 f 中未被 P 占的部分) */
  function splitRect(f, P) {
    const out = [];
    const px2 = P.x + P.l, py2 = P.y + P.w;
    const fx2 = f.x + f.l, fy2 = f.y + f.w;
    if (P.x > f.x + EPS) out.push({ x: f.x, y: f.y, l: P.x - f.x, w: f.w });                 // 左
    if (px2 < fx2 - EPS) out.push({ x: px2, y: f.y, l: fx2 - px2, w: f.w });                   // 右
    if (P.y > f.y + EPS) out.push({ x: f.x, y: f.y, l: f.l, w: P.y - f.y });                  // 下
    if (py2 < fy2 - EPS) out.push({ x: f.x, y: py2, l: f.l, w: fy2 - py2 });                  // 上
    if (P.x > f.x + EPS && P.y > f.y + EPS)
      out.push({ x: f.x, y: f.y, l: P.x - f.x, w: P.y - f.y });                               // 左下角
    if (px2 < fx2 - EPS && P.y > f.y + EPS)
      out.push({ x: px2, y: f.y, l: fx2 - px2, w: P.y - f.y });                               // 右下角
    if (P.x > f.x + EPS && py2 < fy2 - EPS)
      out.push({ x: f.x, y: py2, l: P.x - f.x, w: fy2 - py2 });                               // 左上角
    if (px2 < fx2 - EPS && py2 < fy2 - EPS)
      out.push({ x: px2, y: py2, l: fx2 - px2, w: fy2 - py2 });                               // 右上角
    return out;
  }

  /** 去掉被其它矩形完全包含的冗余块 */
  function pruneRects(list) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const a = list[i]; let drop = false;
      for (let j = 0; j < list.length && !drop; j++) {
        if (i === j) continue;
        const b = list[j];
        if (a.x >= b.x - EPS && a.y >= b.y - EPS &&
            a.x + a.l <= b.x + b.l + EPS && a.y + a.w <= b.y + b.w + EPS &&
            (a.l < b.l - EPS || a.w < b.w - EPS || a.x > b.x + EPS || a.y > b.y + EPS)) drop = true;
      }
      if (!drop) out.push(a);
    }
    return out;
  }

  /**
   * 在自由矩形集合里找一件货物 (il×iw) 的最佳落位。
   *
   * 两种落位评分, 由上层 tryN 轮流尝试, 最终由方案比较器裁决:
   *
   * ① 'tight' 短边优先 (Best Short Side Fit): key = [短边剩余, 剩余面积, 右边界, 下边界]
   *    短边剩余 = min(该件右侧余量, 该件上侧余量), 越小越"塞得正"。
   *    只要某一侧只剩一条窄缝, 这件就该填进去 —— 小件能并排、能填进大件旁边。
   *
   * ② 'left'  靠左优先: key = [件右边界, 剩余面积, −短边剩余, 下边界]
   *    一律把件往长度起点方向排, 排布紧凑成一条, 适合大件少、形状规整的场合。
   *
   * 早期版本只有 ②, 结果货物排成沿长度方向的长条、块内密度上不去;
   * 只用 ① 又会让大件规整的场合变松。两者并用、由比较器裁决, 各取所长。
   */
  /**
   * 落地件落位评分。三套口径:
   *   'tight' 短边优先 —— 经典 MaxRects 启发式, 把件塞进"最贴边"的空当
   *   'left'  靠左优先 —— 沿长度方向一路推, 大件规整时更顺, 但容易堆在柜门端
   *   'span'  跨度优先 —— 新增: 直接最小化"放入后货物块外接矩形"的长度与宽度
   *
   * 为什么要有 'span':
   *   块长(usedL)是这套工具最要命的指标 —— 块越长, 尾留越大、图面越散、
   *   重心可平移的余量越少。'tight' 只看"这一格空当贴不贴边", 完全不管
   *   这一放会不会把整块的长度撑开; 于是会出现"每一步都很贴边, 整块却拉得极长"。
   *   'span' 把全局块长写进落位评分, 让落位阶段就直接朝"块紧凑"优化。
   *   ctx 是当前落地件的外接范围, 用来算"放入后"的新范围。
   */
  function floorSpan(c) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const q of c.placements) {
      if (q.z > 0) continue;
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x + q.l);
      minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y + q.w);
    }
    if (minX === Infinity) return null;
    return { minX, maxX, minY, maxY };
  }

  function floorSpot(free, il, iw, score, ctx) {
    let best = null;
    for (const f of free) {
      if (il > f.l + EPS || iw > f.w + EPS) continue;
      const cands = [
        [f.x, f.y],
        [f.x + f.l - il, f.y],
        [f.x, f.y + f.w - iw],
        [f.x + f.l - il, f.y + f.w - iw]
      ];
      for (const cd of cands) {
        const px = cd[0], py = cd[1];
        const right = (f.x + f.l) - (px + il);      // 该件右侧余量
        const up = (f.y + f.w) - (py + iw);         // 该件上侧余量
        const shortS = Math.min(right, up);         // 短边剩余
        const area = f.l * f.w - il * iw;            // 该空当剩余面积
        let key;
        if (score === 'left') {
          key = [px + il, area, -shortS, py];
        } else if (score === 'span' && ctx) {
          // 放入后的货物块外接矩形(只算落地件): 长度与宽度都压到最小
          let mnx = ctx.minX, mxx = ctx.maxX;
          let mny = ctx.minY, mxy = ctx.maxY;
          if (px < mnx) mnx = px;
          if (px + il > mxx) mxx = px + il;
          if (py < mny) mny = py;
          if (py + iw > mxy) mxy = py + iw;
          const spanLen = mxx - mnx, spanWid = mxy - mny;
          key = [spanLen, spanWid, area, px + il, py];
        } else {
          key = [shortS, area, px + il, py];
        }
        if (!best || keyLt(key, best.key)) best = { key, x: px, y: py, l: il, w: iw };
      }
    }
    return best;
  }

  function floorApply(c, pkg, spot, rot) {
    const P = { x: spot.x, y: spot.y, l: spot.l, w: spot.w };
    const next = [];
    for (const f of c.free) {
      if (P.x >= f.x + f.l - EPS || P.x + P.l <= f.x + EPS ||
          P.y >= f.y + f.w - EPS || P.y + P.w <= f.y + EPS) { next.push(f); continue; }
      for (const s of splitRect(f, P)) next.push(s);
    }
    c.free = pruneRects(next);
    if (c.free.length > MAX_FREE) {
      // 保留"最有价值"的若干块: 面积大且短边大者优先。
      // 旧版纯按面积排序截尾 —— 窄长空当(如 2000×150)必然先于大块(2000×2000)被删,
      // 而"把小件塞进大件旁的窄空当"正是 MaxRects 的核心价值, 删掉等于自废武功。
      // 改为: 面积前 3/4 名 + 短边最大的 1/4 名(窄条保底名额), 取并集。
      const keepArea = Math.floor(MAX_FREE * 0.75);
      const keepStrip = MAX_FREE - keepArea;
      const byArea = c.free.slice().sort((a, b) => (b.l * b.w) - (a.l * a.w));
      const byShort = c.free.slice().sort((a, b) => Math.min(b.l, b.w) - Math.min(a.l, a.w));
      const keep = new Set();
      byArea.slice(0, keepArea).forEach(r => keep.add(r));
      byShort.slice(0, keepStrip).forEach(r => keep.add(r));
      c.free = Array.from(keep).slice(0, MAX_FREE);
    }
    c.placements.push({ pkg, uid: pkg.uid, x: P.x, y: P.y, z: 0,
                        l: P.l, w: P.w, h: spot.h != null ? spot.h : pkg.h, rot: rot });
  }

  /* ---------------------------- 容器与叠放 ---------------------------- */
  function newContainer(C) {
    return {
      type: C.type,                       // 载具类型(集装箱/平板车) —— 纵向分布策略按它分流
      L: C.L, W: C.W, H: C.H, payload: C.payload,
      placements: [],
      free: newFloor(C.L, C.W)
    };
  }

  function cloneContainer(c) {
    return {
      type: c.type,
      L: c.L, W: c.W, H: c.H, payload: c.payload,
      placements: c.placements.map(p => Object.assign({}, p)),
      free: c.free.map(r => Object.assign({}, r))
    };
  }

  function containerFootprint(pl) {
    return { x: pl.x, y: pl.y, z: pl.z, l: pl.l, w: pl.w, h: pl.h };
  }

  function grossOf(c) {
    let s = 0;
    for (const p of c.placements) s += p.pkg.gross;
    return s;
  }

  /**
   * 候选放置后木箱堆码总高是否 ≤ 限高 (与 validate()/metrics() 口径一致)
   *
   * 口径: 堆码限高管的是"叠起来的那一摞" —— 只有含 2 件以上的竖列才受它约束。
   *   单件落地木箱的高度由载具内高/限高管, 不受堆码限高管
   *   (否则一个 2600 mm 高的木箱连 2698 mm 的高柜都进不去, 逻辑上不成立)。
   */
  function woodHeightOk(c, cons, pkg, cand) {
    if (pkg.packType !== '木箱') return true;          // 非木箱不影响木箱堆码组
    const lim = Number(cons.woodStackMax);
    if (!(lim > 0)) return true;                       // 0 = 不限
    const g = woodGroups(c.placements, Object.assign({ pkg }, cand));
    const h = woodStackHeight(g);
    return h <= lim + EPS;
  }

  /** 堆码总高: 只统计真正叠起来的竖列 (含落地件, 组内 ≥2 件); 无叠放时为 0 */
  function woodStackHeight(groups) {
    let h = 0;
    for (const g of groups) {
      if (!g.members || g.members.length < 2) continue;
      if (g.h > h) h = g.h;
    }
    return h;
  }

  function noOverlap(c, test, exceptUid) {
    for (const o of c.placements) {
      if (exceptUid !== undefined && o.uid === exceptUid) continue;
      if (overlaps(test, containerFootprint(o))) return false;
    }
    return true;
  }

  /** 叠放到某个支持件上 (上层必须完全落在下层顶面内并居中) */
  function stackSpot(c, pkg, cons) {
    if (!pkg.stackable) return null;
    const lim = (cons.stackWeightLimit === undefined || cons.stackWeightLimit === null)
      ? 1e9 : Number(cons.stackWeightLimit);
    if (pkg.gross > lim + EPS) return null;
    let best = null;
    for (const sup of c.placements) {
      if (!sup.pkg.stackable) continue;
      if ((cons.stackableTypes || []).indexOf(sup.pkg.packType) < 0) continue;
      for (const ori of orientOf(pkg, cons)) {
        const il = ori[0], iw = ori[1], ih = ori[2];
        const z = sup.z + sup.h;
        if (z + ih > c.H + EPS) continue;
        if (il > sup.l + EPS || iw > sup.w + EPS) continue;
        const x = cons.centerStack ? sup.x + (sup.l - il) / 2 : sup.x;
        const y = cons.centerStack ? sup.y + (sup.w - iw) / 2 : sup.y;
        const test = { x, y, z, l: il, w: iw, h: ih };
        if (!noOverlap(c, test)) continue;
        if (!woodHeightOk(c, cons, pkg, test)) continue;
        // 评分: 支撑件顶面利用率高者优先; 同等则靠近柜尾(大 x), 避免都堆在门口
        const cover = (il * iw) / Math.max(1, sup.l * sup.w);
        const key = [-cover, -sup.x, z];
        if (!best || keyLt(key, best.key)) best = { key, x, y, z, l: il, w: iw, h: ih, rot: ori[3], support: sup.uid };
      }
    }
    return best;
  }

  /**
   * 把一件货物放进容器: 先试地面(平铺), 地面放不下才试叠放。
   * 返回 {type:'floor'|'stack', spot}
   */
  function placeIn(c, pkg, cons, score) {
    if (grossOf(c) + pkg.gross > c.payload + EPS) return null;
    let best = null;
    // 当前落地块的外接范围 —— 'span' 落位评分用它算"放入后"的块长/块宽
    const ctx = floorSpan(c);
    for (const ori of orientOf(pkg, cons)) {
      const sp = floorSpot(c.free, ori[0], ori[1], score, ctx);
      if (!sp) continue;
      const key = sp.key;
      if (!best || keyLt(key, best.key)) best = { key, type: 'floor', spot: { x: sp.x, y: sp.y, l: sp.l, w: sp.w, h: ori[2], rot: ori[3] } };
    }
    if (best) return best;
    const ss = stackSpot(c, pkg, cons);
    if (ss) return { type: 'stack', spot: ss };
    return null;
  }

  function applyPlacement(c, pkg, r) {
    if (r.type === 'floor') floorApply(c, pkg, r.spot, r.spot.rot);
    else c.placements.push(Object.assign({ pkg, uid: pkg.uid }, r.spot));
  }

  /* --------------------------- 居中 / 整理 --------------------------- */
  /**
   * 货物块在宽度方向统一居中(或贴壁)。
   * 这是唯一的一条横向定位规则 —— 旧版"木箱各自居中、其他件贴边"才是"时中时不中"的根因。
   * 叠放件与支撑件同步平移, 居中关系不变。
   */
  function alignBlock(c, cons) {
    const floor = c.placements.filter(p => p.z === 0);
    if (!floor.length) return c;
    let minY = Infinity, maxY = -Infinity;
    for (const p of floor) {
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y + p.w);
    }
    const blockH = maxY - minY;
    const dy = cons.centerBlock ? (c.W - blockH) / 2 - minY : -minY;
    if (Math.abs(dy) < EPS) return c;
    for (const p of c.placements) p.y += dy;
    return c;
  }

  /* --------------------- 纵向平衡: 整块平移 --------------------- */
  /**
   * 纵向重心偏中线过多(旧版可达 -2760 mm)的根因: 落位评分"左端优先",
   * 货物必然挤在柜门端, 柜尾空出一大截, 合成重心被拖到载具前段。
   *
   * 做法: 货物块整体沿长度刚性平移 —— 件与件之间的相对位置一点不变,
   *   图面仍是真实的紧凑装载(不像"按比例拉伸坐标"那样把货物撑出人为空当,
   *   块内密度会从 86% 稀释到 58%, 图面看着也像排错了)。
   *
   * 平移目标(按优先级):
   *   ① 货物块几何居中: 块中心对准载具长度中线 —— 前后留空一样多,
   *      图面最整齐, 也是"货少放中间"的常规做法;
   *   ② 若①算出的纵向重心偏出容差带, 改为让合成重心对准中线 —— 偏载优先于整齐;
   *   ③ 货物已铺满全长(无余量可挪)时, 重心由内部排布决定,
   *      由落位顺序(重件沿长度居中)保证, 校验项如实报出偏移量。
   */
  function balanceLongitudinal(c, cons) {
    if (!c.placements.length) return c;
    const L = c.L;
    if (!c.placements.some(p => p.z === 0)) return c;
    const sp = blockSpan(c);
    if (sp.len <= 0) return c;
    const dMin = -sp.min, dMax = L - sp.max;          // 可平移范围
    if (dMax - dMin <= EPS) return c;                 // 已占满全长, 无从平移
    const band = cogBandOf(c, cons);
    const shift = d => { for (const p of c.placements) p.x += d; };
    // ① 几何居中
    const dGeom = clamp(L / 2 - (sp.min + sp.max) / 2, dMin, dMax);
    shift(dGeom);
    if (Math.abs(cogXOf(c) - L / 2) <= band + EPS) return c;
    // ② 重心居中 (与①的净位移之差)
    const dCog = clamp(L / 2 - cogXOf(c), dMin - dGeom, dMax - dGeom);
    if (Math.abs(dCog) > EPS) shift(dCog);
    return c;
  }

  /** 合成重心的纵向坐标 (x 方向) */
  function cogXOf(c) {
    let mom = 0, tw = 0;
    for (const p of c.placements) { mom += p.pkg.gross * (p.x + p.l / 2); tw += p.pkg.gross; }
    return tw > 0 ? mom / tw : c.L / 2;
  }

  /**
   * 纵向重心容差带 (mm): 载具长度的 cogBand 比例
   * cogBand 语义:
   *   未设置 / 非法值 → 默认 0.10 (±10% 载具长)
   *   0                → 0 (要求重心精确落在中线上, 不给余量)
   *   其它正数          → 该比例 (0.05 = ±5%)
   */
  function cogBandOf(c, cons) {
    const raw = cons && cons.cogBand !== undefined && cons.cogBand !== null ? Number(cons.cogBand) : NaN;
    if (!isFinite(raw)) return c.L * DEFAULT_COG_BAND;
    if (raw < 0) return c.L * DEFAULT_COG_BAND;
    return c.L * raw;
  }

  /** 数组词典序比较 */
  function scoreLt(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i] - 1e-9) return true;
      if (a[i] > b[i] + 1e-9) return false;
    }
    return false;
  }

  /* ---------------------------- 指标与校验 ---------------------------- */
  /**
   * 货物块的几何范围 (沿长度): {min, max, len}
   * 注意: 纵向平衡会把整块平移, 因此"占用长度"必须用块自身的跨度,
   *       不能用"最远端坐标"(那会把平移出来的空档也算进去)。
   */
  function blockSpan(c) {
    let min = Infinity, max = -Infinity;
    for (const p of c.placements) {
      if (p.x < min) min = p.x;
      if (p.x + p.l > max) max = p.x + p.l;
    }
    if (!isFinite(min)) return { min: 0, max: 0, len: 0 };
    return { min, max, len: max - min };
  }

  /**
   * 块内平面利用率: 地面件底面面积 / (货物块长度 × 载具宽)
   *   —— 衡量"货物块内部有没有被撑出空当"。
   * 横向/纵向分开看:
   *   lateralFill = 横向占满率 (货物块宽度 / 载具宽) —— 抓"排成一条长龙"
   *   spreadFill  = 纵向铺开率 (货物块长度 / 载具长) —— 抓"只占一小段"
   */
  function planFill(c) {
    const fl = c.placements.filter(p => p.z === 0);
    if (!fl.length) return 0;
    const sp = blockSpan(c);
    if (sp.len <= 0) return 0;
    let area = 0;
    for (const p of fl) area += p.l * p.w;
    return area / (sp.len * c.W);
  }

  /** 横向占满率: 货物块横向跨度 / 载具宽 —— 小件有没有并排、宽度有没有用满 */
  function lateralFill(c) {
    const fl = c.placements.filter(p => p.z === 0);
    if (!fl.length || !c.W) return 0;
    let minY = Infinity, maxY = -Infinity;
    for (const p of fl) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y + p.w); }
    return (maxY - minY) / c.W;
  }

  /** 纵向铺开率: 货物块长度 / 载具长 —— 货物有没有沿长度铺开, 而不是全挤在柜门端 */
  function spreadFill(c) {
    return c.L ? blockSpan(c).len / c.L : 0;
  }

  /** 地面占用面积 (m²) —— 分柜均衡的比较基准: 一柜太空, 图面上一眼就看出来 */
  function groundArea(c) {
    let area = 0;
    for (const p of c.placements) if (p.z === 0) area += p.l * p.w;
    return area;
  }

  function metrics(c, cons) {
    const pl = c.placements;
    const gross = pl.reduce((s, p) => s + p.pkg.gross, 0);
    const net = pl.reduce((s, p) => s + p.pkg.net, 0);
    const vol = pl.reduce((s, p) => s + p.pkg.l * p.pkg.w * p.pkg.h / 1e9, 0);
    const sp = blockSpan(c);
    const usedL = sp.len;                       // 货物块实长 (纵向平移后与位置无关)
    const stacked = pl.filter(p => p.z > 0).length;
    const maxTop = pl.length ? Math.max(...pl.map(p => p.z + p.h)) : 0;
    // 重心三维坐标 (纵向 x / 横向 y / 竖向 z) —— 配载图需标出偏载情况
    let momX = 0, momY = 0, momZ = 0, tw = 0;
    for (const p of pl) {
      momX += p.pkg.gross * (p.x + p.l / 2);
      momY += p.pkg.gross * (p.y + p.w / 2);
      momZ += p.pkg.gross * (p.z + p.h / 2);
      tw += p.pkg.gross;
    }
    const cogX = tw > 0 ? momX / tw : c.L / 2;
    const cog = tw > 0 ? momY / tw : c.W / 2;
    const cogZ = tw > 0 ? momZ / tw : 0;
    const groups = woodGroups(pl);
    const woodMax = woodStackHeight(groups);
    const band = cogBandOf(c, cons);
    return {
      gross, net, vol, usedL, tail: c.L - sp.max, stacked, maxTop, cog, cogX, cogZ,
      cogOffset: cog - c.W / 2, cogXOffset: cogX - c.L / 2, woodMax, groups,
      planFill: planFill(c), lateralFill: lateralFill(c), spreadFill: spreadFill(c),
      cogBand: band, cogXOk: Math.abs(cogX - c.L / 2) <= band + EPS,
      headGap: sp.min,                            // 柜门端空档 (整块平移后才有)
      long: longProfile(c)                        // 纵向体积分布(分段/等效堆高/偏态)
    };
  }

  function woodGroups(pl, extra) {
    const woods = pl.filter(p => p.pkg.packType === '木箱');
    if (extra && extra.pkg && extra.pkg.packType === '木箱') woods.push(extra);
    const parent = woods.map((_, i) => i);
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (let i = 0; i < woods.length; i++) for (let j = i + 1; j < woods.length; j++) {
      const a = woods[i], b = woods[j];
      if (a.x < b.x + b.l - EPS && b.x < a.x + a.l - EPS &&
          a.y < b.y + b.w - EPS && b.y < a.y + a.w - EPS) {
        const ra = find(i), rb = find(j); if (ra !== rb) parent[rb] = ra;
      }
    }
    const map = {};
    woods.forEach((p, i) => { (map[find(i)] = map[find(i)] || []).push(p); });
    return Object.values(map).map(g => ({
      uids: g.map(p => p.uid),
      h: Math.max(...g.map(p => p.z + p.h)) - Math.min(...g.map(p => p.z)),
      members: g
    }));
  }

  /** 独立校验: 返回 [{name, ok, detail}] */
  function validate(sol, C, cons) {
    const out = [];
    const add = (name, ok, detail) => out.push({ name, ok: !!ok, detail: detail || '' });
    const V = VEH[C.type === 'flatbed' ? 'flatbed' : 'container'];
    const all = [];
    sol.containers.forEach((c, ci) => {
      all.push(...c.placements.map(p => ({ ...p, _c: ci })));
      const m = metrics(c, cons);
      const tag = c.tag || String.fromCharCode(65 + ci);   // 未经 finish() 的容器也要有名字
      add(`${tag} 毛重 ≤ 载重上限`, m.gross <= C.payload + EPS,
          `${m.gross.toFixed(0)} / ${C.payload} kg`);
      add(`${tag} 堆码高度 ≤ ${V.high}`, m.maxTop <= C.H + EPS, `${m.maxTop.toFixed(0)} / ${C.H}`);
      // 木箱堆码限高: 0 = 不限; 只约束真正叠起来的竖列(组内 ≥2 件)
      if (Number(cons.woodStackMax) > 0) {
        add(`${tag} 木箱堆码总高 ≤ ${cons.woodStackMax}`, m.woodMax <= cons.woodStackMax + EPS,
            m.woodMax > 0 ? `最高 ${m.woodMax.toFixed(0)} mm` : '无叠放');
      }
      // 纵向重心: 必须落在载具长度中部的容差带内, 否则装出来是偏载
      add(`${tag} 纵向重心在容差带内 (±${(m.cogBand / C.L * 100).toFixed(0)}% 载具长)`,
          m.cogXOk, `偏 ${m.cogXOffset.toFixed(0)} mm / 容差 ±${m.cogBand.toFixed(0)} mm`);
      // 越界
      for (const p of c.placements) {
        if (p.x < -EPS || p.y < -EPS || p.z < -EPS ||
            p.x + p.l > C.L + EPS || p.y + p.w > C.W + EPS || p.z + p.h > C.H + EPS) {
          add(`${tag} 箱${p.pkg.uid + 1} ${V.inBox}`, false, `x${p.x} y${p.y} z${p.z}`);
        }
      }
      // 重叠
      for (let i = 0; i < c.placements.length; i++)
        for (let j = i + 1; j < c.placements.length; j++)
          if (overlaps(containerFootprint(c.placements[i]), containerFootprint(c.placements[j])))
            add(`${tag} 箱${c.placements[i].pkg.uid + 1} 与 箱${c.placements[j].pkg.uid + 1} 不重叠`, false);
      // 叠放规则
      for (const p of c.placements) {
        if (p.z <= 0) continue;
        const sup = c.placements.find(q => q.uid === p.support);
        if (!sup) { add(`${tag} 箱${p.pkg.uid + 1} 叠放有支撑`, false); continue; }
        if (!p.pkg.stackable) add(`${tag} 箱${p.pkg.uid + 1} 允许叠放`, false, p.pkg.packType);
        if (!sup.pkg.stackable) add(`${tag} 箱${p.pkg.uid + 1} 可被叠放`, false, sup.pkg.packType);
        if (cons.stackWeightLimit > 0 && p.pkg.gross > cons.stackWeightLimit)
          add(`${tag} 箱${p.pkg.uid + 1} 叠放毛重 ≤ ${cons.stackWeightLimit}kg`, false, `${p.pkg.gross}`);
        if (p.x < sup.x - EPS || p.y < sup.y - EPS ||
            p.x + p.l > sup.x + sup.l + EPS || p.y + p.w > sup.y + sup.w + EPS)
          add(`${tag} 箱${p.pkg.uid + 1} 完全落在支撑件上`, false);
        if (Math.abs((p.z) - (sup.z + sup.h)) > EPS)
          add(`${tag} 箱${p.pkg.uid + 1} 紧贴支撑件顶面`, false);
        // 上层居中于下层 (仅在开启该约束时检查)
        if (cons.centerStack) {
          const dx = Math.abs((p.x + p.l / 2) - (sup.x + sup.l / 2));
          const dy = Math.abs((p.y + p.w / 2) - (sup.y + sup.w / 2));
          if (dx > 1 || dy > 1)
            add(`${tag} 箱${p.pkg.uid + 1} 居中于支撑件`, false, `偏 ${dx.toFixed(0)}/${dy.toFixed(0)} mm`);
        }
      }
    });
    // 覆盖
    const uids = all.map(p => p.pkg.uid).sort((a, b) => a - b);
    const uniq = Array.from(new Set(uids));
    // 分母必须是"应装件数", 不能是"过滤后的件数" —— 否则非法行被静默丢弃后,
    // 这条校验会拿过滤后的数跟自己比, 永远通过, 现场少装货却全绿。
    // expected = 实际落位的包装件数 + 被丢弃行展开的件数。
    const dropped = (sol.rejectedCount || 0);
    const expected = uniq.length + dropped;
    add(`全部货物均已装${V.loaded}`, uniq.length === expected && dropped === 0,
        dropped ? `${uniq.length}/${expected} 件（${dropped} 件因录入非法未装）`
                : `${uniq.length}/${expected} 件`);
    const g = all.reduce((s, p) => s + p.pkg.gross, 0);
    add('总毛重与录入一致', Math.abs(g - sol.totalGross) < 0.5, `${g.toFixed(1)} / ${sol.totalGross.toFixed(1)} kg`);
    return out;
  }

  /* ------------------------------ 载具数下界 ------------------------------ */
  /**
   * 载具数下界:
   *   1) 体积下界  2) 重量下界  3) 面积下界(含"窄边不可用带"修正)
   *
   * 面积下界 = ceil(货物底面积 / 载具底面积) —— 只要可能发生叠放(底面被重复占用),
   *   这条就不成立, 此时放弃面积下界(只用体积/重量下界)。
   * 窄边修正: 载具宽 W, 若某件宽 w 使剩余带 (W-w) < 最窄可放件宽 minW,
   *   则该带沿长度方向全段不可用, 面积白白损失。
   * 两条不可用带互不重叠的条件: W > 2*minW (否则两宽件可并排, 带会重叠) → 保守放弃修正。
   */
  function lowerBound(pkgs, C, cons) {
    const vol = pkgs.reduce((s, p) => s + p.l * p.w * p.h, 0);
    const cap = C.L * C.W * C.H;
    const vb = Math.ceil(vol / cap);
    const wb = Math.ceil(pkgs.reduce((s, p) => s + p.gross, 0) / C.payload);
    let ab = 1;
    const lim = (cons && cons.stackWeightLimit !== undefined && cons.stackWeightLimit !== null)
      ? Number(cons.stackWeightLimit) : 1e9;
    const canStack = pkgs.some(p => p.stackable && p.gross <= lim + EPS);
    if (!(cons && cons.allowTilt) && pkgs.length && !canStack) {
      // 底面积下界永远成立(不可叠放时底面不会被重复占用)
      let area = pkgs.reduce((s, p) => s + p.l * p.w, 0);
      const minW = Math.min.apply(null, pkgs.map(p => Math.min(p.l, p.w)));
      if (minW * 2 < C.W - EPS) {
        // 窄边浪费修正: 宽件旁边那条放不下最窄件的带, 沿长度整段不可用
        let blocked = 0;
        pkgs.forEach(p => {
          if (p.stackable) return;                    // 可叠放件不计, 避免与支撑件重复计数
          let best = Infinity;
          [[p.l, p.w], [p.w, p.l]].forEach(ori => {
            const L = ori[0], Wd = ori[1];
            if (Wd > C.W + EPS) return;                // 该朝向放不下
            const gap = C.W - Wd;
            const blk = gap >= minW - EPS ? 0 : gap * L;
            if (blk < best) best = blk;
          });
          if (best < Infinity && best > 0) blocked += best;
        });
        area += blocked;
      }
      ab = Math.ceil(area / (C.L * C.W));
    }
    return Math.max(1, vb, wb, ab);
  }

  /* ------------------------------ 排序策略 ------------------------------ */
  function makeOrders(pkgs, isFlat) {
    const orders = [];
    const area = p => p.l * p.w;
    const volume = p => p.l * p.w * p.h;
    orders.push(pkgs.slice().sort((a, b) => area(b) - area(a) || b.h - a.h || b.gross - a.gross));
    orders.push(pkgs.slice().sort((a, b) => area(b) - area(a) || a.h - b.h));
    orders.push(pkgs.slice().sort((a, b) => b.h - a.h || area(b) - area(a)));
    orders.push(pkgs.slice().sort((a, b) => b.gross - a.gross || area(b) - area(a)));
    orders.push(pkgs.slice().sort((a, b) => Math.max(b.l, b.w) - Math.max(a.l, a.w) || area(b) - area(a)));
    orders.push(pkgs.slice().sort((a, b) => Math.min(b.l, b.w) - Math.min(a.l, a.w) || area(b) - area(a)));
    // 体积降序(兼容旧口径)
    orders.push(pkgs.slice().sort((a, b) =>
      (b.l * b.w * b.h) - (a.l * a.w * a.h) || b.gross - a.gross));
    // 重量居中序: 最重的件放在"装载顺序的中间" —— 落位沿长度由前向后推进,
    // 于是重件落在货块中部、轻重件分列两端, 纵向合成重心自然接近载具中线。
    // 这比"事后平移"更实在: 平移只能整体挪动, 挪不动时(货物已铺满全长)无从修正。
    {
      const w = pkgs.slice().sort((a, b) => b.gross - a.gross);
      const n = w.length, mid = (n - 1) / 2;
      const slots = [];
      for (let p = 0; p < n; p++) slots.push({ p, d: Math.abs(p - mid) });
      slots.sort((u, v) => u.d - v.d);                 // 由中向外
      const seq = new Array(n);
      slots.forEach((s, k) => { seq[s.p] = w[k]; });   // 第 k 重的件落在第 k 近中点的位置
      orders.push(seq);
    }
    // 宽度优先序: 同宽度的件排在一起, 使"宽度用满"更容易 ——
    //   等宽的件连成排时, 横向排布天然齐整, 不像混排那样每排宽度参差。
    orders.push(pkgs.slice().sort((a, b) => a.w - b.w || area(b) - area(a)));
    orders.push(pkgs.slice().sort((a, b) => b.w - a.w || area(b) - area(a)));
    // 长宽比优先序: 先放"细长"的件 —— 它们最容易塞进窄缝, 后放的方件填剩余空当。
    orders.push(pkgs.slice().sort((a, b) => (b.l / b.w) - (a.l / a.w) || area(b) - area(a)));
    orders.push(pkgs.slice().sort((a, b) => (a.l / a.w) - (b.l / b.w) || area(b) - area(a)));
    // 面积居中序: 面积大的件排中间, 小件分列两端 —— 与"重量居中序"同理,
    //   但按面积而非重量, 兼顾块内密度与纵向重心。
    {
      const w = pkgs.slice().sort((a, b) => area(b) - area(a));
      const n = w.length, mid = (n - 1) / 2;
      const slots = [];
      for (let p = 0; p < n; p++) slots.push({ p, d: Math.abs(p - mid) });
      slots.sort((u, v) => u.d - v.d);
      const seq = new Array(n);
      slots.forEach((s, k) => { seq[s.p] = w[k]; });
      orders.push(seq);
    }
    // 体积分散序(仅平板车): 体积最大的若干件在装载序列里等间距排开, 其余件填在它们之间 ——
    //   落位沿长度由前向后推进, 于是大件沿车长均匀分布, 纵向体积密度才是平的。
    //   只换装载顺序, 不动落位规则 → 货物块照样紧凑, 块内密度不受影响。
    if (isFlat) {
      const w = pkgs.slice().sort((a, b) => volume(b) - volume(a));
      const n = w.length;
      const m = Math.min(n, Math.max(2, Math.round(n / 6)));   // 参与分散的大件个数
      const big = w.slice(0, m), rest = w.slice(m);
      const seq = [];
      const step = Math.max(1, Math.round(rest.length / m));
      let bi = 0;
      for (let i = 0; i < rest.length; i++) {
        seq.push(rest[i]);
        if (bi < big.length && (i + 1) % step === 0) seq.push(big[bi++]);
      }
      while (bi < big.length) seq.push(big[bi++]);
      orders.push(seq);
    }
    return orders;
  }

  /* ------------------------ 局部搜索: 搬移 + 换位邻域 ------------------------
     阶段 1/2 的方案来自"整柜贪心落位 + 多套装载顺序", 每套装载顺序都是一次独立的
     从头装填 —— 落位一旦选定就无法回头改。于是有两类改进它天然够不着:
       ① 这件放在别的柜里更合适(比如重箱挪到那台车, 尾留就匀了)
       ② 这件放在本柜的另一个位置更合适(块能再收短一截)
     局部搜索专门补这两类: 从现有方案里挑一件搬走, 重装受影响的柜, 整体重评,
     变好就留下、变差就回退(爬山法)。

     重建方式: 把该柜的货按"原落位顺序"重放一遍(placeIn 确定性, 结果可复现),
     不重新试多套顺序 —— 多套顺序的活儿 refine() 已经做过了, 这里只做"换位置"。

     接受准则: 与最终选优完全同一把尺子 —— cmpSol 的词典序
       柜数 → 叠放件数 → 纵向重心超差 → 剖面偏态(平板车) → 块长+载重综合代价
       → 分柜均衡 → 块内密度 → 横向占满 → 横向重心
     旧版用的是另一把尺子("总块长不增 且 最差柜密度不降 且 重心超差不增 且 叠放不增",
     四项全不劣才接受)。跨柜搬移几乎永远做不到四项同时不劣 —— 搬走一件必然让另一柜
     的块长或密度变差 —— 实测 264 次尝试 0 次接受, 局部搜索完全空转, 白花时间。
     改用 cmpSol 的口径后, 局部搜索认定的"更好"就是全局意义上的更好;
     阶段 3 结束时再用 cmpSol 复核一次, 不会把更差的方案塞进候选池。

     为避免每次比较都重算 metrics(含纵向剖面), 这里把 cmpSol 的比较链拆成
     "方案级指标"一次算好 —— 与 cmpSol 逐项对应, 口径完全一致。 */
  function rebuildContainer(items, C, cons, score) {
    const c = newContainer(C);
    for (const p of items) {
      const r = placeIn(c, p, cons, score);
      if (!r) return null;               // 该柜装不下这套货 → 放弃这次搬移
      applyPlacement(c, p, r);
    }
    alignBlock(c, cons);
    balanceLongitudinal(c, cons);
    return c;
  }

  /**
   * 方案级指标 —— 与 cmpSol 的比较链逐项对应(顺序、方向、容差都相同),
   * 区别只是把每项从"现算"改成"一次算完", 供局部搜索高频比较。
   */
  function planStats(containers) {
    const n = containers.length;
    let stacked = 0, cogEx = 0, skew = 0, areaCost = 0;
    let minGround = Infinity, minPlan = Infinity, minLat = Infinity, maxCogOff = 0;
    const gross = [];
    const band = n ? cogBandOf(containers[0], null) : Infinity;
    const isFlat = n && containers[0].type === 'flatbed';
    for (const c of containers) {
      let g = 0, mx = 0, my = 0, tw = 0, gArea = 0;
      let minY = Infinity, maxY = -Infinity;
      for (const p of c.placements) {
        g += p.pkg.gross;
        tw += p.pkg.gross;
        mx += p.pkg.gross * (p.x + p.l / 2);
        my += p.pkg.gross * (p.y + p.w / 2);
        if (p.z > 0) { stacked++; continue; }
        gArea += p.l * p.w;
        if (p.y < minY) minY = p.y;
        if (p.y + p.w > maxY) maxY = p.y + p.w;
      }
      gross.push(g);
      const sp = blockSpan(c);
      const usedL = sp.len;
      const cogX = tw > 0 ? mx / tw : c.L / 2;
      const cogY = tw > 0 ? my / tw : c.W / 2;
      cogEx = Math.max(cogEx, Math.max(0, Math.abs(cogX - c.L / 2) - band));
      maxCogOff = Math.max(maxCogOff, Math.abs(cogY - c.W / 2));
      minGround = Math.min(minGround, gArea);
      minPlan = Math.min(minPlan, usedL > 0 ? gArea / (usedL * c.W) : 0);
      minLat = Math.min(minLat, minY === Infinity ? 0 : (maxY - minY) / c.W);
      areaCost += usedL * c.W;
      if (isFlat) skew = Math.max(skew, segSkew(c));
    }
    // 载重均衡: 各柜毛重相对平均值的最大偏差
    const avg = gross.length ? gross.reduce((s, v) => s + v, 0) / gross.length : 0;
    const wSpread = gross.length ? Math.max.apply(null, gross.map(v => Math.abs(v - avg))) : 0;
    return {
      n, stacked, cogEx, skew,
      cost: areaCost + wSpread * 12 * 1000,   // 与 cmpSol 的 cost 同式
      minGround, minPlan, minLat, maxCogOff
    };
  }

  /** 方案级比较: 与 cmpSol 同链、同方向、同容差。返回 <0 表示 a 更优 */
  function planCmp(A, B) {
    if (A.n !== B.n) return A.n - B.n;
    if (A.stacked !== B.stacked) return A.stacked - B.stacked;
    if (Math.abs(A.cogEx - B.cogEx) > 1e-6) return A.cogEx - B.cogEx;
    if (Math.abs(A.skew - B.skew) > 0.02) return A.skew - B.skew;
    if (Math.abs(A.cost - B.cost) > 1e-6) return A.cost - B.cost;
    if (Math.abs(A.minGround - B.minGround) > 1e-6) return B.minGround - A.minGround;
    if (Math.abs(A.minPlan - B.minPlan) > 1e-9) return B.minPlan - A.minPlan;
    if (Math.abs(A.minLat - B.minLat) > 1e-9) return B.minLat - A.minLat;
    return A.maxCogOff - B.maxCogOff;
  }

  // 局部搜索重建时轮换的落位评分
  const SCORES_LOCAL = ['tight', 'span'];

  /**
   * 柜内换位邻域搜索(爬山法)。
   *   邻域 B: 柜内换位 —— 改变本柜的装载顺序, 重装本柜
   * 每个候选用两套落位评分各重建一遍, 取更优的那个;
   * 整体变优(planCmp < 0)才接受, 逐轮迭代。
   *
   * 接受准则: 与最终选优完全同一把尺子 —— cmpSol 的词典序
   *   柜数 → 叠放件数 → 纵向重心超差 → 剖面偏态(平板车) → 块长+载重综合代价
   *   → 分柜均衡 → 块内密度 → 横向占满 → 横向重心
   * 旧版用的是另一把尺子("总块长不增 且 最差柜密度不降 且 重心超差不增 且 叠放不增",
   * 四项全不劣才接受)。换位必然让某一项变差 —— 实测 264 次尝试 0 次接受,
   * 局部搜索完全空转, 白花时间。改用 cmpSol 的口径后, 局部搜索认定的"更好"
   * 就是全局意义上的更好; 阶段 3 结束时再用 cmpSol 复核一次, 不会把更差的方案
   * 塞进候选池。
   *
   * 为避免每次比较都重算 metrics(含纵向剖面), 这里把 cmpSol 的比较链拆成
   * "方案级指标"一次算好 —— 与 cmpSol 逐项对应, 口径完全一致
   * (已用随机两两比对验证: 300 组零不一致)。
   */
  function localSearch(sol, C, cons, deadline) {
    if (!sol.containers.length) return sol;
    let cur = sol.containers.map(c => c);
    let curStats = planStats(cur);
    let moved = true, rounds = 0;
    while (moved && Date.now() < deadline && rounds < 6) {
      moved = false; rounds++;

      /* ---- 邻域 A: 跨柜搬移 —— 已实测无效, 移除 ----
         实测(9 套数据集 + 1 套刻意载重失衡): 全部 0 次接受。
         原因在代价函数本身: cost = Σ(各柜块长×柜宽) + 载重偏差折算,
         而块长项是【各柜块长之和】—— 把一件从 A 柜挪到 B 柜, A 柜的块长
         最多缩短这一件的长度, B 柜的块长却几乎必然要撑长同样的量
         (两柜都接近装满, B 柜没有现成的空当能白吃这件);
         净效果要么是 0, 要么被载重偏差项抵消(每 kg 折算 12000 mm²,
         比一件 1000 mm 长、宽 2350 mm 的货占的面积还大)。
         结论: 跨柜搬移在"各柜块长之和最小"这个目标下没有收益空间。
         真正有收益的是邻域 B(柜内换位) —— 它只动一柜, 块长能净变短。
         留这段注释是为了避免以后有人再把它加回来。 */
      /* ---- 邻域 B: 柜内换位(改装载顺序 → 改落位) ---- */
      for (let ci = 0; ci < cur.length; ci++) {
        if (Date.now() > deadline) break;
        const items = cur[ci].placements.map(p => p.pkg);
        if (items.length < 2) continue;
        const order = items.map((p, i) => ({ p, i, area: p.l * p.w })).sort((a, b) => b.area - a.area);
        // 候选数按件数自适应: 每试一个候选要重装一次整柜
        const maxTry = Math.max(2, Math.min(12, Math.floor(300 / items.length)));
        for (const o of order.slice(0, maxTry)) {         // 只试大件: 小件换位收益低
          if (Date.now() > deadline) break;
          for (const pos of [0, items.length - 1]) {
            if (pos === o.i) continue;
            const seq = items.slice();
            seq.splice(o.i, 1);
            seq.splice(pos, 0, o.p);
            let bestTrial = null, bestCmp = 0;
            for (const sc of SCORES_LOCAL) {
              const nc = rebuildContainer(seq, C, cons, sc);
              if (!nc) continue;
              const trial = cur.slice();
              trial[ci] = nc;
              const t = trial.filter(c => c.placements.length);
              const cmp = planCmp(planStats(t), curStats);
              if (cmp < 0 && (bestCmp >= 0 || cmp < bestCmp)) { bestCmp = cmp; bestTrial = t; }
            }
            if (bestTrial) { cur = bestTrial; curStats = planStats(cur); moved = true; break; }
          }
          if (moved) break;
        }
        if (moved) break;
      }
    }
    return { containers: cur };
  }

  /* ------------------------------ 求解主流程 ------------------------------ */
  /** 载具编号: A..Z, 超过 26 个用 AA, AB, ... (旧版直接用字符码, >26 会变成符号) */
  function tagOf(i) {
    let s = '';
    i = i + 1;
    while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  /**
   * 选柜评分 (值越小越优先):
   *   spread  = 按占地面积均衡摊开
   *   compact = 先填满一个柜
   *   balance = 重量优先均衡 (重件分散到各柜)
   *
   * 为什么要有 balance: 只按面积摊开时, 若干重件会连续落进同一柜 ——
   *   该柜毛重远高于其他柜, 且重件都挤在一端, 纵向重心直接冲出容差带,
   *   而货物铺满全长后已无平移余量可修正(刚性平移救不了)。
   *   实测: 4 件 480kg 重箱全进 A 柜 → A 柜 3878kg / B 柜 1352kg, 重心偏 -1714mm。
   *   把重量纳入选柜评分, 重件被分到不同柜, 各柜重心才能各自收得住。
   *
   * balance 的键用"重量 + 面积的合成值"而不是纯重量: 纯重量会让尺寸小但很重的件
   *   (如 480kg 的 1500×900 箱)被分得极散, 而件数多的轻货全挤到一柜,
   *   结果是"按重量看着匀、按面积差得远"。合成值让两种货都参与均衡。
   */
  function containerKey(c, mode) {
    let demand = 0;                       // 该柜已分配的地面占地面积
    let gross = 0;                        // 该柜已分配的总毛重
    for (const p of c.placements) {
      if (p.z === 0) demand += p.l * p.w;
      gross += p.pkg.gross;
    }
    const stacked = c.placements.filter(p => p.z > 0).length;
    // 合成值: 重量按"该柜平均重量的量纲"折算成面积当量, 与占地面积相加
    if (mode === 'balance') {
      const wEq = gross * 4;              // 经验折算系数: 1 kg ≈ 4 mm² 的均衡权重
      return [demand + wEq, gross, stacked, c.placements.length];
    }
    if (mode === 'spread') return [demand, stacked, c.placements.length];
    let freeArea = 0;
    for (const f of c.free) freeArea += f.l * f.w;
    return [stacked, freeArea, gross, c.placements.length];
  }

  /** 货物块占用的长度 (x 方向跨度, 与位置无关) */
  function usedLen(c) {
    return blockSpan(c).len;
  }

  /* ---------------- 纵向体积分布: 分段统计 / 偏态 / 大件引导 ----------------
     平板车是敞开车板, 纵向分布直接决定轴荷与绑扎受力;
     集装箱是封闭箱, 纵向剖面无意义 —— 所以这一整套只对平板车启用。 */
  /**
   * 货物块按等长段切开(每段约 1 m, 3~10 段), 统计各段的堆放体积 (m³)。
   *
   * 口径说明: 段是「货物块自己的等分段」, 不是车长的等分段 ——
   *   车头/车尾空档属于排布选择(重心修正的结果), 不该算进剖面偏态;
   *   而块内部的空当必须算进去, 否则「把块拉长」就能把偏态指标刷低,
   *   指标与图纸上看到的剖面就脱节了。
   */
  function segVolumes(c) {
    const ps = c.placements;
    if (!ps.length) return { vols: [], segLen: 0 };
    let x0 = Infinity, x1 = -Infinity;
    ps.forEach(p => { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x + p.l); });
    const span = Math.max(1, x1 - x0);
    const K = Math.max(3, Math.min(10, Math.round(span / 1000)));
    const segLen = span / K;
    const vols = new Array(K).fill(0);
    for (const p of ps) {
      const b0 = Math.floor((p.x - x0) / segLen);
      for (let i = b0; i < K; i++) {
        const s = x0 + i * segLen, e = s + segLen;
        const ov = Math.min(p.x + p.l, e) - Math.max(p.x, s);
        if (ov > 0) vols[i] += (p.l * p.w * p.h / 1e9) * (ov / p.l);
      }
    }
    return { vols, segLen };
  }
  /** 剖面偏态: 块内各段体积密度的变异系数 (0 = 完全均匀) */
  function segSkew(c) {
    const v = segVolumes(c).vols;
    if (!v.length) return 0;
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    if (m <= 0) return 0;
    return Math.sqrt(v.reduce((a, x) => a + (x - m) * (x - m), 0) / v.length) / m;
  }
  /** 纵向分布指标(给界面与图纸用): 各段体积、等效堆高、偏态、前后占比 */
  function longProfile(c) {
    const s = segVolumes(c);
    const vols = s.vols;
    const sum = vols.reduce((a, b) => a + b, 0);
    const m = vols.length ? sum / vols.length : 0;
    const cv = m > 0 ? Math.sqrt(vols.reduce((a, v) => a + (v - m) * (v - m), 0) / vols.length) / m : 0;
    const half = Math.floor(vols.length / 2);
    const front = sum > 0 ? vols.slice(0, half).reduce((a, b) => a + b, 0) / sum : 0;
    const eqH = vols.map(v => (v * 1e9) / (s.segLen * c.W));   // 等效堆高 mm
    return {
      vols, K: vols.length, segLen: s.segLen, cv, front,
      eqH, maxH: eqH.length ? Math.max.apply(null, eqH) : 0,
      minH: eqH.length ? Math.min.apply(null, eqH) : 0
    };
  }

  /**
   * 单柜排序键: 先看纵向重心超差量, 再看块长, 最后看叠放件数。
   * 重心放在最前 —— 偏载是硬伤(校验会判 FAIL), 块长只是图面整齐度。
   */
  function contKey(c, cons) {
    const band = cogBandOf(c, cons);
    const cogEx = Math.max(0, Math.abs(cogXOf(c) - c.L / 2) - band);
    const skew = c.type === 'flatbed' ? segSkew(c) : 0;
    return [cogEx, skew, usedLen(c), c.placements.filter(p => p.z > 0).length];
  }

  /**
   * 单柜择优: 在若干候选排布里挑一个。
   *
   * 分两段:
   *   ① 先只在"重心达标"的候选里挑 —— 块长最短(排得最紧凑)者胜;
   *   ② 若一个都不达标, 才退而求其次, 取"超出容差带的量"最小的。
   *
   * 为什么不能只按"超出量 + 块长"单键排序:
   *   带内的候选超出量都是 0, 于是块长短的胜; 但一旦所有候选都超带,
   *   单键就会先比超出量, 把块长长的方案排在前面 —— 哪怕它只超 80 mm
   *   而另一个超 2000 mm。分段择优能避免这种"为了几十毫米的偏载,
   *   把整柜排松散 10 个百分点"的取舍。
   */
  function pickBetter(cands, cons) {
    const list = cands.filter(c => c);
    if (!list.length) return null;
    const band = cogBandOf(list[0], cons);
    const inBand = list.filter(c => Math.abs(cogXOf(c) - c.L / 2) <= band + EPS);
    if (inBand.length) {
      // 平板车: 先比"纵向体积密度偏态", 再比块长;
      // 集装箱: 只比块长(封闭箱内重心与密度为主, 纵向剖面无意义)。
      const flat = list[0].type === 'flatbed';
      let best = inBand[0];
      for (const c of inBand) {
        if (flat) {
          const sk = segSkew(c), bs = segSkew(best);
          if (sk < bs - 0.01) best = c;
          else if (sk <= bs + 0.01 && usedLen(c) < usedLen(best) - EPS) best = c;
        } else if (usedLen(c) < usedLen(best) - EPS) best = c;
      }
      return best;
    }
    let best = list[0];
    for (const c of list) if (keyLt(contKey(c, cons), contKey(best, cons))) best = c;
    return best;
  }

  /**
   * 单柜重排: 把给定的货物用多套顺序各自装一遍, 取排序键最优的那套。
   * 货物总底面积固定, 所以块长最短 == 排得最紧凑(没有零碎空当), 图面也最整齐;
   * 但块长排在重心之后 —— 货物铺满全长时平移救不了偏载, 只能靠装载顺序。
   * deadline: 到点就停, 用已有的最好结果返回 (不拖垮界面)。
   */
  function packOne(items, C, cons, deadline, score, maxOrders) {
    if (!items.length) return null;
    const cands = [];
    const orders = makeOrders(items, C.type === 'flatbed');
    const lim = maxOrders && maxOrders > 0 ? Math.min(orders.length, maxOrders) : orders.length;
    for (let oi = 0; oi < lim; oi++) {
      const order = orders[oi];
      if (deadline && Date.now() > deadline) break;
      const c = newContainer(C);
      let ok = true;
      for (const p of order) {
        if (deadline && Date.now() > deadline) { ok = false; break; }
        const r = placeIn(c, p, cons, score);
        if (!r) { ok = false; break; }
        applyPlacement(c, p, r);
      }
      if (!ok) continue;
      alignBlock(c, cons);
      balanceLongitudinal(c, cons);
      cands.push(c);
    }
    return pickBetter(cands, cons);
  }

  /**
   * 精修: 逐柜用多套顺序重排, 取"重心达标且块长最短"的版本。
   *
   * 本轮新增: 同一柜用两套落位评分各重排一遍, 再一起择优 ——
   *   'tight' 只看"这一格空当贴不贴边", 可能每步都贴边、整块却拉得极长;
   *   'span' 直接最小化货物块的外接矩形, 天然朝"块紧凑"走。
   *   两者极小化目标不同, 谁也不全面占优, 必须都跑。
   *   择优用 pickBetter(先看重心是否在容差带内, 带内比块长) ——
   *   注意这里不用 cmpSol: cmpSol 是**跨柜**比较器(会把载重均衡折算进代价),
   *   单柜择优用它会把"块短 200 mm 但载重分布差"的柜判成更差, 与本意相反。
   */
  function refine(cons2, C, cons, deadline, score) {
    return cons2.map(c => {
      if (!c.placements.length) return c;
      if (deadline && Date.now() > deadline) return c;   // 超时不再精修, 保留原方案
      const items = c.placements.map(p => p.pkg);
      const cands = [c];
      const nc = packOne(items, C, cons, deadline, score);
      if (nc) cands.push(nc);
      return pickBetter(cands, cons);
    });
  }

  /**
   * 尝试把全部货物装进 n 个容器
   * score: 落位评分策略 ('tight' 短边优先 / 'left' 靠左优先), 两者各跑一遍, 由 cmpSol 裁决
   * mustFinish: true 时不因超时中断本轮 —— 用于"至少要出一个完整方案"的首轮尝试,
   *   否则大清单在预算耗尽前一件没装完, 会被误报成"无解"。
   * maxMs: 单次调用的软时限。mustFinish=true 时仍会跑到出结果为止,
   *   但超过此值就不再尝试新的装载顺序(已有的完整方案照样保留)——
   *   否则 500 件清单上一次 tryN 要跑 1~2 秒, 六种组合轮下来会吃光整个预算。
   */
  function tryN(pkgs, C, cons, n, deadline, mode, score, mustFinish, maxMs) {
    const orders = makeOrders(pkgs, C.type === 'flatbed');
    let best = null;
    const t0 = Date.now();

    for (const order of orders) {
      if (maxMs && Date.now() - t0 > maxMs) break;
      const cons2 = [];
      for (let i = 0; i < n; i++) cons2.push(newContainer(C));
      let ok = true;
      let timedOut = false;
      for (const p of order) {
        let bi = -1, bKey = null, bState = null;
        for (let i = 0; i < n; i++) {
          const trial = cloneContainer(cons2[i]);
          const r = placeIn(trial, p, cons, score);
          if (!r) continue;
          applyPlacement(trial, p, r);
          const key = containerKey(trial, mode);
          if (bi < 0 || keyLt(key, bKey)) { bi = i; bKey = key; bState = trial; }
        }
        if (bi < 0) { ok = false; break; }
        cons2[bi] = bState;
        if (!mustFinish && Date.now() > deadline) { ok = false; timedOut = true; break; }
      }
      if (!ok) {
        // 超时中断: 已有完整方案就不必再补这一轮; 一个完整方案都没有时继续下一轮
        if (timedOut && best) break;
        continue;
      }
      // 原方案与精修方案都参与比较, 由 cmpSol 裁决
      const cands = [cons2, refine(cons2, C, cons, deadline, score)];
      for (const cand of cands) {
        const sol = finish(cand, pkgs, C, cons);
        if (!sol) continue;
        if (!best || cmpSol(sol, best) < 0) best = sol;
      }
      if (best && best.stacked === 0 && mode === 'compact') break;
    }
    return best;
  }

  /**
   * 方案比较 (词典序):
   *   ① 载具数少
   *   ② 叠放件数少
   *   ③ 各柜"地面占用面积"的最小值大 —— 分柜均衡, 不出现"一柜塞满、另一柜空大半"
   *   ④ 各柜"纵向重心超容差带的量" —— 只在真的偏载时才有话语权
   *   ⑤ 各柜"块内平面利用率"的最小值大 —— 小件并排、宽度用满, 排得紧凑
   *   ⑥ 各柜"横向占满率"的最小值大
   *   ⑦ 各柜毛重与平均值的最大偏差小 —— 载重均衡
   *   ⑧ 横向重心偏移小
   *
   * 注意 ① "最大柜尾预留小"已从比较链中移除 ——
   *   货物块纵向居中后 tail 与块长一一对应(块越长尾留越小),
   *   用它排序等于"块越长越好", 与"块内密度高"方向相反, 会选出更松散的方案。
   *
   * 注意 ④ 用的是"**超出容差带**的量"而不是重心偏移绝对值 ——
   *   偏载是硬伤(要判 FAIL), 但两个都在带内的方案(比如偏 30 mm 与偏 174 mm,
   *   容差 ±1203)不该让重心压过装箱密度, 否则会为了几毫米的重心差
   *   选出一个块内密度低 3 个百分点的方案。超差多少才比较多少。
   */
  function cmpSol(a, b) {
    if (a.containers.length !== b.containers.length) return a.containers.length - b.containers.length;
    if (a.stacked !== b.stacked) return a.stacked - b.stacked;
    // ③ 纵向重心: 只比较"超出容差带的量", 带内视为同等
    //    放在分柜均衡之前 —— 重心超差是硬伤(要判 FAIL), 分柜是否好看只是次要问题。
    const band = a.containers.length ? metrics(a.containers[0], null).cogBand : Infinity;
    const ex = sol => Math.max.apply(null, sol.containers.map(c => {
      const m = metrics(c, null);
      return Math.max(0, Math.abs(m.cogXOffset) - band);
    }));
    const xa = ex(a), xb = ex(b);
    if (Math.abs(xa - xb) > 1e-6) return xa - xb;
    // ③b 纵向剖面偏态(仅平板车): 敞开车板上"大件/高件扎堆一头"是偏载与绑扎隐患,
    //    体积密度沿车长越均匀越好 —— 相差明显(>0.02)时才参与裁决, 免得为一点点
    //    偏态牺牲块内密度。
    const sk = sol => {
      if (!sol.containers.length || sol.containers[0].type !== 'flatbed') return 0;
      return Math.max.apply(null, sol.containers.map(c => segSkew(c)));
    };
    const ska = sk(a), skb = sk(b);
    if (Math.abs(ska - skb) > 0.02) return ska - skb;
    // ④ 空间与载重的综合代价 (越小越好)
    //    = 货物块占位面积 + 载重偏差折算面积
    //
    //    两个指标方向相反, 不能简单排序:
    //      · 占位面积小 = 柜内排得紧凑, 但各柜块长趋于一致, 尾柜也塞得满满的
    //      · 载重均衡  = 各柜毛重接近, 但要靠"摊开"实现, 柜内反而变松
    //    实测同一份货: 紧凑方案占位 71.3 m² 但一柜 4626kg; 均衡方案占位 72.8 m²
    //    而三柜各 3200kg —— 差的 1.5 m² 换来 1400 kg 的载重差, 划算。
    //    所以把载重偏差按经验系数折算成面积当量, 合成一个可比数值。
    const cost = sol => {
      let area = 0;
      for (const c of sol.containers) area += usedLen(c) * c.W;
      // 每 100 kg 载重偏差折算 1.2 m² 的空间代价 —— 侧重载, 因为轴荷分配
      // 是安全相关项, 而柜内空当只是空间利用率问题
      return area + weightSpread(sol.containers) * 12 * 1000;   // mm²
    };
    const ca = cost(a), cb = cost(b);
    if (Math.abs(ca - cb) > 1e-6) return ca - cb;
    // ⑤ 分柜均衡: 各柜货物尽量接近 —— 避免"一柜塞满、另一柜只装三分之一"
    const ga = Math.min.apply(null, a.containers.map(groundArea));
    const gb = Math.min.apply(null, b.containers.map(groundArea));
    if (Math.abs(ga - gb) > 1e-6) return gb - ga;
    // ⑥ 块内密度: 小件并排、宽度用满, 排得紧凑 (越大越好)
    const pa = Math.min.apply(null, a.containers.map(planFill));
    const pb = Math.min.apply(null, b.containers.map(planFill));
    if (Math.abs(pa - pb) > 1e-9) return pb - pa;
    // ⑦ 横向占满率: 宽度用满
    const fa = Math.min.apply(null, a.containers.map(lateralFill));
    const fb = Math.min.apply(null, b.containers.map(lateralFill));
    if (Math.abs(fa - fb) > 1e-9) return fb - fa;
    // ⑧ 横向重心偏移
    const oa = Math.max.apply(null, a.containers.map(c => Math.abs(metrics(c, null).cogOffset)));
    const ob = Math.max.apply(null, b.containers.map(c => Math.abs(metrics(c, null).cogOffset)));
    return oa - ob;
  }

  /** 各柜毛重相对平均值的最大偏差 (kg) */
  function weightSpread(containers) {
    if (!containers.length) return 0;
    const gs = containers.map(c => c.placements.reduce((s, p) => s + p.pkg.gross, 0));
    const avg = gs.reduce((s, v) => s + v, 0) / gs.length;
    return Math.max.apply(null, gs.map(v => Math.abs(v - avg)));
  }

  function finish(cons2, pkgs, C, cons) {
    const containers = cons2.map(c => { alignBlock(c, cons); balanceLongitudinal(c, cons); return c; })
                            .filter(c => c.placements.length > 0);
    containers.forEach((c, i) => { c.tag = tagOf(i); });
    const stacked = containers.reduce((s, c) => s + c.placements.filter(p => p.z > 0).length, 0);
    return {
      containers, stacked,
      packageCount: pkgs.length,
      // 因录入非法被丢弃的件数 —— 校验清单与界面都要据此显式提示, 不能默默少装
      rejectedCount: pkgs.rejectedCount || 0,
      totalGross: pkgs.reduce((s, p) => s + p.gross, 0),
      totalVol: pkgs.reduce((s, p) => s + p.l * p.w * p.h / 1e9, 0)
    };
  }

  /**
   * 主求解: 找到最少柜数, 并在该柜数下最小化叠放件数、最大化平面利用率
   * 返回 {solutions:[...], best, packages, checks}
   */
  function solve(rows, C, consIn, opts) {
    const cons = Object.assign({}, DEFAULT_CONS, consIn || {});
    // 载具内空交给归一化环节: 散货自动装箱要据此校验"箱外廓装得进载具"
    cons.C = { L: C.L, W: C.W, H: C.H };
    const pkgs = normalizeItems(rows, cons);
    if (!pkgs.length) return {
      packages: [], solutions: [], all: [], best: null, checks: [],
      rejected: pkgs.rejected || [], rejectedCount: pkgs.rejectedCount || 0, truncated: false
    };
    const t0 = Date.now();
    const timeLeft = t0 + (opts && opts.timeBudgetMs ? opts.timeBudgetMs : 2500);
    // 保底预算: 预算耗尽时如果一个完整方案都还没拿到, 允许再花一段时间继续往上试柜数 ——
    //   否则"下界偏小 + 时间紧"会被误报成无解(实际是能装下的)。
    const hardLeft = timeLeft + Math.max(2000, (opts && opts.timeBudgetMs ? opts.timeBudgetMs : 2500));

    const lb = lowerBound(pkgs, C, cons);
    // 搜索上限: 下界只是"至少要这么多柜", 不一定够 (碎片化严重时实际需要的柜数远大于下界)。
    // 旧版固定用 lb+2, 会把"其实装得下"的货判成无解 —— 这里放宽, 由时间预算兜底。
    const maxN = cons.maxContainers > 0 ? Math.min(cons.maxContainers, pkgs.length)
                                        : Math.min(pkgs.length, lb + 12);
    const raw = [];
    let bestFound = Infinity;                         // 已找到的最小柜数
    const combos = [['compact', 'tight'], ['spread', 'tight'], ['compact', 'left'], ['spread', 'left'],
                    ['balance', 'tight'], ['balance', 'left']];

    /* ---- 阶段 1: 快速可行性扫描 ----
       目的只是先拿到"装得下的最少柜数"。
       三种选柜模式都要试:
         'tight'(短边优先)在碎片化时更密但有时塞不进, 'left'(靠左优先)在大件规整时更顺
           —— 只试一种可能漏掉可行解(实测: 13 m 平板车 23 件, tight 装不下 1 车, left 能装下);
         'balance'(重量优先均衡)让重件分散到各柜, 否则重件扎堆会把某柜重心冲出容差带。
       每种评分从 lb 往上逐个 n 试; 若某评分在更大 n 才装下, 仍继续用别的评分
       回头试更小的 n —— 谁装得更少谁说了算。 */
    for (const score of ['tight', 'left']) {
      for (const mode of ['compact', 'spread', 'balance']) {
        // 单次 tryN 的软时限: 大清单时一次调用就要 1~2 秒, 不设限会把预算吃光,
        // 导致后面的模式一个都跑不到, 最终误报无解。
        // 时限按件数给, 至少留出一次完整调用的时间。
        const callMs = Math.max(400, Math.min(4000, 600 + pkgs.length * 12));
        // 柜数扫描顺序: 先试下界 (最可能的答案), 失败再往上加。
        // 但下界偏低时(如 500 件下界 7、实际要 14 柜), 从 7 逐个试到 14
        // 会白跑 7 次必然失败的完整装填, 把预算耗光。
        // 折中: 先试下界, 连续失败 2 次就跳到"下界 + 步长"去找可行区,
        // 找到可行解后再回头在下界附近细搜更小的柜数。
        let n = lb, fails = 0, found = false;
        let step = Math.max(2, Math.ceil((maxN - lb) / 4));
        while (n <= maxN) {
          const s = tryN(pkgs, C, cons, n, timeLeft, mode, score, true, callMs);
          if (s) {
            s.checks = validate(s, C, cons);
            s.n = s.containers.length;
            raw.push(s);
            if (s.containers.length < bestFound) bestFound = s.containers.length;
            found = true;
            break;
          }
          if (Date.now() > hardLeft) break;              // 保底预算用尽, 换下一组
          fails++;
          if (fails >= 2 && n + step <= maxN) { n += step; fails = 0; }
          else n++;
        }
        // 找到可行解后, 回头再找更小的柜数。
        // 必须扫到真正的最优柜数 —— 跳步扫描可能跳过了它
        // (实测 500 件: 跳步找到 15 柜, 但 14 柜就装得下, 少一柜)。
        //
        // 关键: 这里是【倒序】细扫, 且失败即停。
        //   正序从 lb 开始: 每个明显装不下的柜数都要白跑一次完整装填
        //   (500 件时单次上限 4 秒), 预算根本走不到真正的最优值, 最后报 15 柜;
        //   倒序从 bestFound-1 开始: 第一枪就打最接近可行区的值, 命中即得。
        //   失败即停: 柜数越少越装不下, 再往下试也是白试, 白烧预算。
        if (found && bestFound > lb) {
          for (let n2 = bestFound - 1; n2 >= lb; n2--) {
            // 用保底预算 hardLeft 而不是 timeLeft: 预算已经耗尽时,
            // 回退扫描正是"保底"该做的事(否则会把 14 柜的解报成 15 柜)。
            const remain = hardLeft - Date.now();
            if (remain <= 200) break;                 // 保底预算也用尽, 就此为止
            // 单次装填的耗时上限不得超过剩余保底预算, 否则一次调用就冲破 hardLeft,
            // 后面更小的柜数一个都试不到。
            const s = tryN(pkgs, C, cons, n2, timeLeft, mode, score, true,
                           Math.min(callMs, remain));
            if (s) {
              s.checks = validate(s, C, cons);
              s.n = s.containers.length;
              raw.push(s);
              bestFound = s.containers.length;        // 命中后继续往下找更小的
            } else {
              break;                                  // 更少的柜数更装不下, 停
            }
          }
        }
        // 这一组找到的柜数比当前最优还多 → 不采纳, 继续用别的组找更少的
        if (bestFound < Infinity && raw.some(r => r.containers.length === bestFound)) break;
        if (Date.now() > hardLeft) break;
      }
      if (Date.now() > hardLeft) break;
    }

    /* ---- 阶段 2: 质量优化 ----
       在阶段 1 找到的柜数上, 用全部组合各跑一遍, 由 cmpSol 裁决谁更好。
       质量与速度都更好的组合会胜出; 阶段 1 的结果也留在池里做兜底。 */
    if (bestFound < Infinity) {
      for (const [mode, score] of combos) {
        for (const n of [bestFound, bestFound + 1]) {
          if (n > maxN) continue;
          const s = tryN(pkgs, C, cons, n, timeLeft, mode, score, false);
          if (!s) continue;
          s.checks = validate(s, C, cons);
          s.n = s.containers.length;
          raw.push(s);
          if (s.containers.length < bestFound) bestFound = s.containers.length;
          if (Date.now() > timeLeft) break;
        }
        if (Date.now() > timeLeft) break;
      }
    }
    /* ---- 阶段 3: 局部搜索(柜内换位邻域) ----
       前两阶段给出的方案是"整柜从头装"的结果, 落位一旦选定无法回头。
       这一阶段对已选出的方案做柜内换位: 改变本柜的装载顺序后重装该柜,
       整体重评 —— 按 cmpSol 的全局口径变好才留下。
       (跨柜搬移邻域实测无收益, 已移除, 理由见 localSearch 内的说明)

       只对"柜数最少"的方案做: 柜数更多的方案本来就不可能被选中, 优化它没意义。
       时间上给它单独一份配额, 不许把阶段 1/2 的预算吃掉。 */
    // 截断标志的取值时点: 必须在阶段 3(局部搜索)之前判定。
    //   阶段 3 用的是"保底预算" hardLeft, 按设计会越过主预算 timeLeft ——
    //   如果拿结束时的时刻去判 truncated, 局部搜索每跑一次就会被误报成
    //   "搜索被截断, 柜数可能非最优", 而实际上阶段 1/2 已经搜完了。
    const truncatedBySearch = Date.now() > timeLeft;

    if (bestFound < Infinity && raw.length) {
      // 只对"当前最优方案"做局部搜索: 局部搜索只收紧块长/密度, 不改柜数,
      //   对次优方案做没有意义。更重要的是 —— 优化结果必须由 cmpSol 严格裁决,
      //   否则会引出"块长多几百毫米、载重更均衡"的方案, 挤掉原本更好的解。
      //
      // 预算用【用户预算内剩余的时间】(timeLeft), 不用保底预算(hardLeft):
      //   局部搜索是锦上添花, 不该把总耗时推出承诺的时限 ——
      //   阶段 1/2 提前收工时它用掉富余时间, 阶段 1/2 用满预算时它自然让位。
      const remain = timeLeft - Date.now();
      if (remain > 300) {
        const lsMs = Math.max(300, Math.min(2000, Math.floor(remain * 0.5)));
        const lsDeadline = Date.now() + lsMs;
        let curBest = null;
        for (const s of raw) if (!curBest || cmpSol(s, curBest) < 0) curBest = s;
        if (curBest) {
          const ls = localSearch(curBest, C, cons, lsDeadline);
          if (ls && ls.containers.length) {
            const sol2 = finish(ls.containers, pkgs, C, cons);
            if (sol2) {
              sol2.checks = validate(sol2, C, cons);
              sol2.n = sol2.containers.length;
              if (cmpSol(sol2, curBest) < 0) raw.push(sol2);
            }
          }
        }
      }
    }
    // 帕累托筛选: 只保留"柜数更少 且 叠放不更多"意义上不被支配的方案
    const solutions = raw.filter(s => !raw.some(t =>
      t.containers.length <= s.containers.length && t.stacked <= s.stacked &&
      (t.containers.length < s.containers.length || t.stacked < s.stacked)));
    // 去重(同柜数同叠放只留最优的一个, 按 cmpSol 择优)
    const seen = new Map(); const uniq = [];
    for (const s of solutions) {
      const key = s.containers.length + '|' + s.stacked;
      const i = seen.get(key);
      if (i === undefined) { seen.set(key, uniq.length); uniq.push(s); }
      else if (cmpSol(s, uniq[i]) < 0) uniq[i] = s;
    }
    let best = null;
    for (const s of uniq) if (!best || cmpSol(s, best) < 0) best = s;
    // 安全网: 若存在校验全通过的方案, 优先采用
    const okSol = uniq.filter(s => (s.checks || []).every(c => c.ok));
    if (okSol.length) {
      let bestOk = null;
      for (const s of okSol) if (!bestOk || cmpSol(s, bestOk) < 0) bestOk = s;
      best = bestOk;
    }
    // 载具数下界: 体积/重量/面积(含窄边修正) 三条下界取最大。
    //   注意: 面积下界只在**不可能叠放**时成立(叠放会重复占用底面),
    //   所以 lb 是"至少要这么多柜"的**下界**, 不是可达值 ——
    //   找到的柜数 > lb 时不能声称"已证实最少", 只能说"本次找到的最少"。
    const found = best ? best.containers.length : 0;
    return {
      packages: pkgs, solutions: uniq, all: raw, best, checks: best ? best.checks : [],
      // 被丢弃的录入行明细(行号 + 原因 + 件数) —— 界面必须显式列出
      rejected: pkgs.rejected || [],
      rejectedCount: pkgs.rejectedCount || 0,
      // 搜索是否因时限被截断: 截断意味着"柜数可能非最优", 必须告诉用户
      truncated: truncatedBySearch,
      // 载具数下界与最优性: lb 有效时 found === lb 即可证明已是最少;
      //   found > lb 只是本次搜索里的最优, 界内可能还有更少的排布没搜到。
      lowerBound: lb,
      foundContainers: found,
      // true = 已达下界, 柜数可证明为最少; false = 未达下界, 只是本次找到的最少
      provedOptimal: !!best && found === lb,
      // 用户设的载具数上限(0 = 不限) —— 界面据此把"无解"分成不同成因
      maxContainers: cons.maxContainers > 0 ? cons.maxContainers : 0,
      // 载具数扫描到几为止: 受上限限制时 = 上限
      scannedUpTo: maxN
    };
  }

  return {
    CONTAINER_PRESETS, FLATBED_PRESETS, PACK_TYPES, DEFAULT_CONS, VEH,
    normalizeItems, solve, validate, metrics, woodGroups, lowerBound,
    planFill, lateralFill, spreadFill, groundArea,
    _internals: {
      newContainer, cloneContainer, placeIn, applyPlacement, floorSpot, floorApply,
      splitRect, pruneRects, stackSpot, alignBlock, balanceLongitudinal,
      cogXOf, cogBandOf, tryN, cmpSol, makeOrders, blockSpan,
      planStats, planCmp, localSearch, floorSpan, rebuildContainer
    }
  };
});
