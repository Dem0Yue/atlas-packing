/* view3d.js —— 三维装载视图模块（纯本地 / 无三方库 / 不联网）
 *
 * 与 draw.js 的分工:
 *   draw.js  = 工程图 (A3 纯黑白制图, 进打印与 PDF)
 *   view3d.js= 屏幕上的三维查看 (着色、旋转、缩放), 不进打印, 不进 PDF
 *
 * 渲染方式: 自己写软渲染器 (Canvas 2D + Uint32 像素缓冲 + 深度缓冲 z-buffer),
 *   不用 WebGL —— 保证单文件离线可用, 且在只有集显的机器上也能跑。
 *   遮挡用真 z-buffer (逐像素射线与平面求交), 不是画家算法, 所以不会出现
 *   "大箱面盖住后面小箱"的错位。
 *
 * 坐标: x = 柜内长方向(0 = 柜门端), y = 柜内宽, z = 高 (mm)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.装箱View3D = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const D2R = Math.PI / 180;

  /* ------------------------------ 向量 ------------------------------ */
  function v3(x, y, z) { return { x: x, y: y, z: z }; }
  function sub(a, b) { return v3(a.x - b.x, a.y - b.y, a.z - b.z); }
  function dot(a, b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
  function cross(a, b) {
    return v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
  }
  function len(a) { return Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z); }
  function norm(a) { const l = len(a) || 1; return v3(a.x / l, a.y / l, a.z / l); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ------------------------------ 相机 ------------------------------ */
  function Camera() {
    this.az = 0.72;       // 方位角(绕 z), 弧度 —— 正值让柜长方向在屏幕上向右
    this.el = 0.40;       // 仰角
    this.zoom = 1;        // 1 = 适应窗口
    this.tx = 0; this.ty = 0; this.tz = 0;   // 目标点(mm)
    this.panX = 0; this.panY = 0;            // 屏幕平移(px)
    this.fov = 42 * D2R;
    this.fitDist = 0;          // 由视图组件按画布尺寸算出的"装得下"距离
    /* 正交投影开关: 俯视/正视/侧视用正交(平行投影) —— 柜体长边在屏幕上严格平行,
       读图时能直接对尺寸; 等轴视角保持透视(要空间感)。用户一拖动就退回透视。 */
    this.ortho = false;
  }
  Camera.prototype.basis = function () {
    // 仰角上限放到 90°(π/2): 正交俯视要真正的「正上方」才没有透视缩短
    // (俯视 83° 时柜宽方向会被压缩 0.7%, 长宽比与工程图对不上)。
    const el = clamp(this.el, -1.5707, 1.5707);
    const ce = Math.cos(el), se = Math.sin(el);
    // f 是「eye → target」的视线方向。仰角取正 = 相机在目标上方,
    // 所以 f 的 z 分量必须为负 —— 写成正会把相机放到货物下面去。
    const f = v3(ce * Math.cos(this.az), ce * Math.sin(this.az), -se);  // 视线方向
    let r = cross(f, v3(0, 0, 1));
    // el = ±90° 时 f 与 z 轴平行, cross 结果为零向量 —— 取方位角给出的极限方向,
    // 这样正上方俯视时画面不会突然横过来(旧的固定 (1,0,0) 只在 az=90° 时碰巧对)。
    if (len(r) < 1e-6) r = v3(Math.sin(this.az), -Math.cos(this.az), 0);
    r = norm(r);
    const u = norm(cross(r, f));
    return { f: f, r: r, u: u };
  };

  /* --------------------------- 颜色与光照 --------------------------- */
  const PACK_COLOR = {
    '木箱': [190, 148, 92],
    '铁托': [128, 150, 164],
    '铁架': [108, 126, 146],
    '纸箱': [216, 190, 142],
    '散货': [162, 168, 150],
    '其他': [170, 170, 166]
  };
  const LIGHTS = [
    { d: norm(v3(-0.45, -0.70, 0.85)), k: 0.52 },   // 主光: 左上前
    { d: norm(v3(0.65, 0.35, 0.25)), k: 0.20 }     // 补光: 右后
  ];
  const AMBIENT = 0.56;

  function baseColorOf(box, mode) {
    if (mode === 'mono') return [168, 170, 172];
    if (mode === 'seq') {
      const h = ((box.seq || 1) * 47) % 360;
      return hsv2rgb(h / 360, 0.42, 0.86);
    }
    const t = box.packType || '其他';
    if (PACK_COLOR[t]) return PACK_COLOR[t];
    for (const k in PACK_COLOR) if (t.indexOf(k) >= 0) return PACK_COLOR[k];
    return PACK_COLOR['其他'];
  }
  function hsv2rgb(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i;
    const p = v * (1 - s), q = v * (1 - f * s), tt = v * (1 - (1 - f) * s);
    let r, g, b;
    switch (i % 6) {
      case 0: r = v; g = tt; b = p; break;
      case 1: r = q; g = v; b = p; break;
      case 2: r = p; g = v; b = tt; break;
      case 3: r = p; g = q; b = v; break;
      case 4: r = tt; g = p; b = v; break;
      default: r = v; g = p; b = q; break;
    }
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
  }
  /**
   * 面着色: 兰伯特漫反射 + 一点高光。
   *   eye: 相机位置(mm)。用于算视线方向, 做出高光 —— 没有高光时所有面
   *   只有明暗两档, 箱体看起来像纸板剪影, 完全没有材质感。
   */
  function shadeColor(base, n, eye, p0, spec) {
    let k = AMBIENT;
    for (const L of LIGHTS) { const d = dot(n, L.d); if (d > 0) k += d * L.k; }
    k = clamp(k, 0, 1.45);
    let r = base[0] * k, g = base[1] * k, b = base[2] * k;
    // 高光: 半程向量与法线点积的锐幂 —— 朝向主光的顶面/侧面会有一道亮边。
    // 强度必须小: 地板是一整块大平面, 高光一强就整片过曝成白纸,
    // 网格线与接地阴影全被吃掉(实测 232 的地板直接被推到 255)。
    if (eye && p0 && spec !== false) {
      const v = norm(sub(eye, p0));
      for (const L of LIGHTS) {
        const h = norm(v3(L.d.x + v.x, L.d.y + v.y, L.d.z + v.z));
        const s = dot(n, h);
        if (s > 0) {
          const sp = Math.pow(s, 34) * 34 * L.k;
          r += sp; g += sp; b += sp;
        }
      }
    }
    return [clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255)];
  }
  function u32(r, g, b) {
    return (255 << 24) | (b << 16) | (g << 8) | r;
  }
  /* 品名/规格/包装都是用户录入的原文, 进 innerHTML 前必须转义:
     录入一个「<铁架>」就会把提示框的标签结构撑坏。 */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ------------------------------ 场景 ------------------------------ */
  /* scene = { container, boxes:[], center, radius }
     box = { x,y,z,l,w,h, color, kind:'item'|'frame', id, seq, meta } */
  function buildScene(opts) {
    const C = opts.container;
    const boxes = [];
    let id = 0;
    (opts.items || []).forEach(it => {
      const b = {
        x: it.x, y: it.y, z: it.z, l: it.l, w: it.w, h: it.h,
        kind: 'item', id: id++, seq: it.seq || 0,
        packType: it.packType || '其他',
        name: it.name || '', spec: it.spec || '',
        gross: it.gross || 0, uid: it.uid
      };
      b.color = baseColorOf(b, opts.colorMode || 'pack');
      boxes.push(b);
    });
    if (opts.showFrame !== false) {
      const t = Math.max(24, Math.min(C.L, C.W, C.H) * 0.012);
      const fc = [126, 130, 134];
      const push = (x, y, z, l, w, h) => {
        boxes.push({ x: x, y: y, z: z, l: l, w: w, h: h, kind: 'frame',
          id: id++, seq: 0, color: fc });
      };
      if (C.type === 'flatbed') {
        // 平板车: 车板 + 四周低护栏(车板用浅色, 免得货物压在一块深板上认不出)
        boxes.push({ x: 0, y: 0, z: -70, l: C.L, w: C.W, h: 70, kind: 'frame',
          id: id++, seq: 0, color: [176, 176, 170] });
        push(0, 0, 0, C.L, t, t);
        push(0, C.W - t, 0, C.L, t, t);
        push(0, 0, 0, t, C.W, t);
        push(C.L - t, 0, 0, t, C.W, t);
      } else {
        // 集装箱: 12 条棱做成细梁(每个方向都是 t×t 截面, 不是整面墙)
        push(0, 0, 0, C.L, t, t);                 // 下长棱 ×2
        push(0, C.W - t, 0, C.L, t, t);
        push(0, 0, C.H - t, C.L, t, t);           // 上长棱 ×2
        push(0, C.W - t, C.H - t, C.L, t, t);
        push(0, 0, 0, t, C.W, t);                 // 端面横棱 ×4
        push(C.L - t, 0, 0, t, C.W, t);
        push(0, 0, C.H - t, t, C.W, t);
        push(C.L - t, 0, C.H - t, t, C.W, t);
        push(0, 0, 0, t, t, C.H);                 // 立柱 ×4
        push(C.L - t, 0, 0, t, t, C.H);
        push(0, C.W - t, 0, t, t, C.H);
        push(C.L - t, C.W - t, 0, t, t, C.H);
      }
      // 地板面 + 接地阴影 (kind='shadow')
      //   为什么要有: 没有地面时箱体是"浮"着的, 一眼看不出谁坐在谁上面 ——
      //   而三维视图的第一用途就是核对叠放关系与有没有悬空。
      //   做法: 地板是一块薄板(顶面 z=0, 与货箱底面齐平), 每个货箱在地板上
      //   投一块偏移的暗斑。暗斑画在 z=0.2~0.4 (略高于地板、低于箱体顶面),
      //   于是: 地板被暗斑压住、货箱又把暗斑遮住, 三者层次都对。
      //   阴影方向按主光方向算, 箱越高影子越长、越淡 —— 空间感才立得住。
      {
        // 地板色要比背景明显暗一档, 否则整块地板与背景混成一片,
        // 箱体就像浮在白纸上(实测 232 的地板与 246 的背景几乎分不开)。
        const fc2 = [196, 196, 190];
        // 平板车的车板顶面已是 z=0, 不必再铺一层地板(会被车板挡住)
        if (C.type !== 'flatbed') {
          // 顶面取 z=-1(不是 0): 货箱底面就在 z=0, 两者共面会 z-fighting,
          // 画面上会出现地板与箱底互相闪烁的麻点。
          boxes.push({ x: 0, y: 0, z: -4, l: C.L, w: C.W, h: 3, kind: 'floor',
            id: id++, seq: 0, color: fc2 });
        }
        // 接地阴影: 每件货在地板上留一块比自身底面略大的暗斑。
        //   略大(而不是正好等大)才能从箱体四周露出一圈 —— 那圈暗边就是"坐在地上"的证据;
        //   正好等大则完全被箱体盖住, 一点接地感都没有。
        //   悬空的件(叠在别的件上)不投到地板, 否则会凭空多出一块影子。
        const lx = LIGHTS[0].d.x, ly = LIGHTS[0].d.y;
        const ln = Math.hypot(lx, ly) || 1;
        const sdx = -lx / ln, sdy = -ly / ln;        // 影子落向背光侧
        // 阴影贴在哪一层:
        //   集装箱 —— 地板顶面 z=-1, 阴影取 -0.9~ -0.8(浮在地板上方 0.1 mm)
        //   平板车 —— 车板顶面就是 z=0, 阴影必须浮在车板之上, 否则整块阴影
        //              埋在车板实体里, 一根也看不见
        const shZ = C.type === 'flatbed' ? 0.05 : -0.9;
        (opts.items || []).forEach(it => {
          if (it.z > 1) return;                      // 悬空件不落地
          const ox = sdx * 110, oy = sdy * 110;      // 沿背光方向偏移
          const pad = 130;                            // 四周外扩, 露出一圈接地暗边
          const x0 = clamp(it.x + ox - pad, 0, C.L), x1 = clamp(it.x + it.l + ox + pad, 0, C.L);
          const y0 = clamp(it.y + oy - pad, 0, C.W), y1 = clamp(it.y + it.w + oy + pad, 0, C.W);
          if (x1 - x0 < 1 || y1 - y0 < 1) return;
          boxes.push({ x: x0, y: y0, z: shZ, l: x1 - x0, w: y1 - y0, h: 0.1,
            kind: 'shadow', id: id++, seq: 0, color: [162, 162, 160] });
        });
      }
      // 地板网格: 每 1 m 一条纵线, 每 0.5 m 一条横线, 极浅, 只给尺度参照
      const gc = [176, 176, 172];
      const step = 1000, gy = 500;
      for (let gx = step; gx < C.L; gx += step) {
        boxes.push({ x: gx - 4, y: 0, z: -0.95, l: 8, w: C.W, h: 0.05, kind: 'floor', id: id++, seq: 0, color: gc });
      }
      for (let gw = gy; gw < C.W; gw += gy) {
        boxes.push({ x: 0, y: gw - 4, z: -0.95, l: C.L, w: 8, h: 0.05, kind: 'floor', id: id++, seq: 0, color: gc });
      }
    }
    const cx = C.L / 2, cy = C.W / 2, cz = C.H / 2;
    const radius = Math.sqrt(cx * cx + cy * cy + cz * cz) || 1;
    return { container: C, boxes: boxes, center: v3(cx, cy, cz), radius: radius };
  }

  /* --------------------------- 相机与投影参数 --------------------------- */
  /* unit: 1 个 CSS 像素对应多少个「投影像素」(设备像素比 × 超采样倍数)。
     相机平移量 cam.panX/panY 始终以 CSS 像素为单位, 投影时再乘 unit ——
     这样手机高分屏上画面按设备像素渲染而不糊, 而交互与取景仍按 CSS 像素思考。 */
  /* 正交取景: 每毫米对应多少像素(缩放系数 S)。
     场景在两个基向量 r/u 上的投影范围由载具角点决定, 留 26px 边距。
     S 必须与画布分辨率无关 —— 以 CSS 像素为基准算好再乘 unit(设备像素 × 超采样),
     否则渲染(设备像素空间)与拾取(CSS 像素空间)会算出两套缩放, 点哪儿都不对。 */
  function orthoFitScale(scene, b, target, cssW, cssH) {
    const C = scene.container;
    let ex = 0, ey = 0;
    for (const x of [0, C.L]) for (const y of [0, C.W]) for (const z of [0, C.H]) {
      const dx = x - target.x, dy = y - target.y, dz = z - target.z;
      const px = dx * b.r.x + dy * b.r.y + dz * b.r.z;
      const py = dx * b.u.x + dy * b.u.y + dz * b.u.z;
      if (Math.abs(px) > ex) ex = Math.abs(px);
      if (Math.abs(py) > ey) ey = Math.abs(py);
    }
    ex = ex || 1; ey = ey || 1;
    const m = 26;
    const sx = (cssW / 2 - m) / ex, sy = (cssH / 2 - m) / ey;
    return Math.max(1e-6, Math.min(sx, sy));
  }
  /* 正交射线: 屏幕点 → 平行射线。方向恒为视线方向 f, 起点沿 -f 退到场景之外,
     保证起点不在任何货件内部(透视里靠 insideBox 排除"相机在件内"的情形)。 */
  function orthoRay(P, px, py, D0) {
    const sx = (px - P.cx) / P.S, sy = -((py) - P.cy) / P.S;
    return {
      o: v3(P.eye.x + P.b.r.x * sx + P.b.u.x * sy - P.b.f.x * D0,
            P.eye.y + P.b.r.y * sx + P.b.u.y * sy - P.b.f.y * D0,
            P.eye.z + P.b.r.z * sx + P.b.u.z * sy - P.b.f.z * D0),
      d: P.b.f
    };
  }
  function frameParams(scene, cam, W, H, unit) {
    const b = cam.basis();
    // 目标点: 构造函数把 tx/ty/tz 初始化为 0 表示「未设置」, 故用 || 回落柜中心。
    // 别改成「有值就用」: 0 是哨兵值, 那样未设置的相机就会盯着柜角而不是柜中心(自测 3 会挂)。
    const target = v3(cam.tx || scene.center.x, cam.ty || scene.center.y, cam.tz || scene.center.z);
    const base = cam.fitDist > 0 ? cam.fitDist : scene.radius * 2.55;   // 0 = 还没拟合过
    const dist = base / (cam.zoom > 0 ? cam.zoom : 1);
    const eye = v3(target.x - b.f.x * dist, target.y - b.f.y * dist, target.z - b.f.z * dist);
    const focal = (H / 2) / Math.tan(cam.fov / 2);
    const ps = unit || 1;                       // 平移量换算到投影像素
    const cx = W / 2 + cam.panX * ps, cy = H / 2 + cam.panY * ps;
    if (cam.ortho) {
      // 正交: 屏幕坐标 = 中心 + 基向量投影 × S(无透视除法 —— 平行线永远平行)
      const cssW = W / ps, cssH = H / ps;
      const zoom = cam.zoom > 0 ? cam.zoom : 1;
      const S = orthoFitScale(scene, b, target, cssW, cssH) * zoom * ps;
      return { b: b, target: target, dist: dist, eye: eye, focal: focal,
               cx: cx, cy: cy, ortho: true, S: S };
    }
    return { b: b, target: target, dist: dist, eye: eye, focal: focal,
             cx: cx, cy: cy, ortho: false, S: 0 };
  }
  /* --------------------- 双指捏合(触屏缩放 + 平移) ---------------------
     锚点法: 捏合开始时, 记下「两指中点」压住的那个世界点(用射线求交取真实深度),
     之后每一帧都解一次平移量, 让这个世界点始终投影在当前两指中点上。
     缩放会改变相机距离, 透视下「屏幕位移 ↔ 世界位移」不是线性的, 所以必须按深度解:
       屏幕 x = 画面中心 + panX + focal·(P-target)·r / ((P-target)·f + dist)
     平移量 panX/panY 始终是 CSS 像素, 渲染时再乘单位换算到设备像素。 */
  function pinchAnchor(scene, cam, cssW, cssH, mx, my) {
    const base = cam.fitDist > 0 ? cam.fitDist : scene.radius * 2.55;
    const zoom0 = cam.zoom > 0 ? cam.zoom : 1;
    const dist0 = base / zoom0;
    const P = frameParams(scene, cam, cssW, cssH);
    const focal = (cssH / 2) / Math.tan(cam.fov / 2);
    if (P.ortho) {
      /* 正交: 缩放只改缩放系数 S, 不改「视线深度」—— 锚点用世界点在 (r,u) 上的坐标(mm)。
         捏合后 S 按比例变, 平移量让锚点仍落在两指中点上。 */
      const D0 = P.dist + scene.radius * 3 + 1000;
      const R = orthoRay(P, mx, my, D0);
      let t = null;
      for (const b of scene.boxes) {
        if (b.kind !== 'item') continue;
        const tt = rayBox(R.o, R.d, b);
        if (tt != null && (t == null || tt < t)) t = tt;
      }
      if (t == null) t = D0 + P.dist;            // 没压到货: 落在过目标点的平面上
      const p = v3(R.o.x + R.d.x * t, R.o.y + R.d.y * t, R.o.z + R.d.z * t);
      const qx = p.x - P.target.x, qy = p.y - P.target.y, qz = p.z - P.target.z;
      return { base: base, zoom0: zoom0, c: 0,
               pr: qx * P.b.r.x + qy * P.b.r.y + qz * P.b.r.z,
               pu: qx * P.b.u.x + qy * P.b.u.y + qz * P.b.u.z,
               focal: focal, cssW: cssW, cssH: cssH, ortho: true, S0: P.S };
    }
    let c = 0, pr = 0, pu = 0;
    const t = rayDepth(scene, cam, cssW, cssH, mx, my);
    if (t != null) {
      const sx = (mx - P.cx) / P.focal, sy = -((my) - P.cy) / P.focal;
      const d = v3(P.b.f.x + P.b.r.x * sx + P.b.u.x * sy,
                   P.b.f.y + P.b.r.y * sx + P.b.u.y * sy,
                   P.b.f.z + P.b.r.z * sx + P.b.u.z * sy);
      const qx = P.eye.x + d.x * t - P.target.x,
            qy = P.eye.y + d.y * t - P.target.y,
            qz = P.eye.z + d.z * t - P.target.z;
      c  = qx * P.b.f.x + qy * P.b.f.y + qz * P.b.f.z;
      pr = qx * P.b.r.x + qy * P.b.r.y + qz * P.b.r.z;
      pu = qx * P.b.u.x + qy * P.b.u.y + qz * P.b.u.z;
    } else {
      // 没压到货物: 退化为「过目标点、垂直视线」的平面上的锚点
      c = 0;
      pr = (mx - P.cx) * dist0 / focal;
      pu = -(my - P.cy) * dist0 / focal;
    }
    return { base: base, zoom0: zoom0, c: c, pr: pr, pu: pu, focal: focal,
             cssW: cssW, cssH: cssH };
  }
  function pinchSolve(a, mx, my, distNow, d0) {
    const s = d0 > 0 ? distNow / d0 : 1;
    const zoom = clamp(a.zoom0 * s, 0.25, 12);
    if (a.ortho) {
      // 正交: 缩放改的是缩放系数 S, 平移量按锚点在 (r,u) 上的坐标(mm)解
      const S = a.S0 * s;
      return { zoom: zoom,
               panX: (mx - a.cssW / 2) - a.pr * S,
               panY: (my - a.cssH / 2) + a.pu * S };
    }
    const dist = a.base / zoom;
    const depth = a.c + dist;
    const k = Math.abs(depth) > 1e-6 ? 1 / depth : 0;
    return {
      zoom: zoom,
      panX: (mx - a.cssW / 2) - a.focal * a.pr * k,
      panY: (my - a.cssH / 2) + a.focal * a.pu * k
    };
  }
  /* 射线取交: 返回射线命中最近货物件的距离(没命中返回 null) —— 捏合锚点取深度用 */
  function rayDepth(scene, cam, W, H, px, py) {
    const P = frameParams(scene, cam, W, H);
    let o, d;
    if (P.ortho) {
      const R = orthoRay(P, px, py, P.dist + scene.radius * 3 + 1000);
      o = R.o; d = R.d;
    } else {
      const sx = (px - P.cx) / P.focal, sy = -((py) - P.cy) / P.focal;
      o = P.eye;
      d = v3(P.b.f.x + P.b.r.x * sx + P.b.u.x * sy,
             P.b.f.y + P.b.r.y * sx + P.b.u.y * sy,
             P.b.f.z + P.b.r.z * sx + P.b.u.z * sy);
    }
    let best = null;
    for (const b of scene.boxes) {
      if (b.kind !== 'item') continue;
      if (!P.ortho && insideBox(P.eye, b)) continue;
      const t = rayBox(o, d, b);
      if (t != null && (best == null || t < best)) best = t;
    }
    return best;
  }
  function projectPoint(p, P) {
    const v = sub(p, P.eye);
    const z = dot(v, P.b.f);
    if (P.ortho) {
      // 正交: x/y 直接按缩放系数线性映射, 不做透视除法 —— 平行线投影后仍平行
      return { x: P.cx + dot(v, P.b.r) * P.S, y: P.cy - dot(v, P.b.u) * P.S, z: z };
    }
    if (z <= 1) return null;
    const x = dot(v, P.b.r), y = dot(v, P.b.u);
    return { x: P.cx + x * P.focal / z, y: P.cy - y * P.focal / z, z: z };
  }

  /* ------------------------------ 光栅化 ------------------------------ */
  const FACES = [
    [0, 1, 3, 2], [4, 5, 7, 6],
    [0, 1, 5, 4], [2, 3, 7, 6],
    [0, 2, 6, 4], [1, 3, 7, 5]
  ];
  const EDGES = [
    [0, 1], [1, 3], [3, 2], [2, 0],
    [4, 5], [5, 7], [7, 6], [6, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];
  function cornersOf(b) {
    const c = [];
    for (let i = 0; i < 8; i++) {
      c.push(v3(b.x + (i & 1 ? b.l : 0), b.y + (i & 2 ? b.w : 0), b.z + (i & 4 ? b.h : 0)));
    }
    return c;
  }

  /* 光栅化整个场景 -> { color:Uint32Array, depth:Float32Array, ids:Int32Array }
     两遍绘制:
       ① 面片: 逐像素「射线与平面求交」算真实深度, 写进 z-buffer;
       ② 棱线: 全部面片写完之后再统一画。
     旧版把棱线夹在面片之间交替画 —— 共面的相邻箱体, 谁的面后画谁就把公共棱盖掉,
     几个箱体于是「连成一片」; 而且棱线沿棱每 2px 撒一个点, 画出来是虚线;
     拖动旋转时还会整段跳过棱线, 转起来箱与箱之间就没了分界。
     现在: 棱线按线段逐像素走 + 覆盖率混合(抗锯齿), 公共棱不会被面片盖掉, 拖动时也照画。
     ssaa>1 时先超采样再降采样 —— 轮廓边缘不再锯齿。 */
  function rasterize(scene, cam, W, H, opts) {
    opts = opts || {};
    const ssaa = opts.ssaa > 1 ? Math.round(opts.ssaa) : 1;
    const RW = W * ssaa, RH = H * ssaa;
    const color = new Uint32Array(RW * RH);
    const depth = new Float32Array(RW * RH);
    const ids = new Int32Array(RW * RH);
    const bg = opts.bg != null ? opts.bg : u32(246, 246, 243);
    color.fill(bg);
    depth.fill(Infinity);
    ids.fill(-1);
    const P = frameParams(scene, cam, RW, RH, ssaa * (opts.dpr > 0 ? opts.dpr : 1));
    const showFrame = opts.showFrame !== false;
    const boxes = [];
    for (const b of scene.boxes) if (showFrame || b.kind !== 'frame') boxes.push(b);
    // ① 面片
    for (const b of boxes) {
      const cs = cornersOf(b);
      const bc = v3(b.x + b.l / 2, b.y + b.w / 2, b.z + b.h / 2);
      for (const f of FACES) {
        const q = f.map(i => cs[i]);
        const n = faceNormal(q, bc);
        if (!n) continue;
        // 背面剔除: 正交按视线方向判(法线背向 f 即背面); 透视按相机位置判
        if (P.ortho ? (dot(n, P.b.f) >= 0) : (dot(n, sub(P.eye, q[0])) <= 0)) continue;
        const scr = q.map(p => projectPoint(p, P));
        // 有顶点在相机后方 -> 只跳过这一个面。旧版在这里直接放弃整帧,
        // 于是放大到相机进入柜内时整屏空白。
        if (scr.some(s => !s)) continue;
        const col = u32.apply(null, shadeColor(b.color, n, P.eye, q[0], b.kind !== 'floor' && b.kind !== 'shadow'));
        fillPoly(scr, n, q[0], P, col, b.id, color, depth, ids, RW, RH);
      }
    }
    // ② 棱线(所有面片之后画, 不会被后画的面盖掉)
    //    地板与阴影不画棱线: 阴影四边描一圈深色就变成"框", 地板网格描线
    //    会把 1 m 网格画成密密麻麻的深色条, 反而看不清尺度。
    for (const b of boxes) {
      if (b.kind === 'floor' || b.kind === 'shadow') continue;
      drawBoxEdges(b, cornersOf(b), P, color, depth, RW, RH, ssaa);
    }
    if (ssaa > 1) return downsample(color, depth, ids, W, H, ssaa);
    return finish(color, depth, ids, W, H);
  }
  function finish(color, depth, ids, W, H) {
    return { color: color, depth: depth, ids: ids, W: W, H: H };
  }
  /* 超采样降采样: 颜色取块内平均(得到抗锯齿的轮廓), 深度取最近(可见面), id 取块心样本 */
  function downsample(color, depth, ids, W, H, s) {
    const oc = new Uint32Array(W * H);
    const od = new Float32Array(W * H);
    const oi = new Int32Array(W * H);
    const inv = 1 / (s * s);
    const half = Math.floor(s / 2);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let r = 0, g = 0, b = 0, dmin = Infinity, idMin = -1;
        for (let sy = 0; sy < s; sy++) {
          const row = (y * s + sy) * (W * s);
          for (let sx = 0; sx < s; sx++) {
            const idx = row + x * s + sx;
            const c = color[idx];
            r += c & 255; g += (c >> 8) & 255; b += (c >> 16) & 255;
            const dd = depth[idx];
            if (dd < dmin) { dmin = dd; idMin = ids[idx]; }   // id 与深度取同一个「最近面」样本
          }
        }
        const o = y * W + x;
        oc[o] = u32(Math.round(r * inv), Math.round(g * inv), Math.round(b * inv));
        od[o] = dmin;
        oi[o] = idMin;
      }
    }
    return finish(oc, od, oi, W, H);
  }
  function faceNormal(q, bc) {
    const n = norm(cross(sub(q[1], q[0]), sub(q[2], q[0])));
    if (!n || !isFinite(n.x)) return null;
    const fc = v3((q[0].x + q[1].x + q[2].x + q[3].x) / 4,
                  (q[0].y + q[1].y + q[2].y + q[3].y) / 4,
                  (q[0].z + q[1].z + q[2].z + q[3].z) / 4);
    const out = sub(fc, bc);
    if (dot(n, out) < 0) return v3(-n.x, -n.y, -n.z);
    return n;
  }
  /* 扫描线填充: 边函数判断内外, 深度用「射线与平面求交」得到真实距离 */
  function fillPoly(poly, n, p0, P, col, id, color, depth, ids, W, H) {
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      area += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area) < 1e-9) return;
    const sgn = area > 0 ? 1 : -1;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    const x0 = Math.max(0, Math.floor(minX)), x1 = Math.min(W - 1, Math.ceil(maxX));
    const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(H - 1, Math.ceil(maxY));
    if (x1 < x0 || y1 < y0) return;
    const A = dot(sub(p0, P.eye), n);
    const dnF = dot(P.b.f, n), dnR = dot(P.b.r, n), dnU = dot(P.b.u, n);
    // 每条边的边函数值除以边长 = 该像素到这条边的屏幕距离(px)
    const edgeLen = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      edgeLen.push(Math.hypot(b.x - a.x, b.y - a.y) || 1);
    }
    const ortho = !!P.ortho;
    for (let py = y0; py <= y1; py++) {
      const sy = ortho ? -((py + 0.5) - P.cy) / P.S : -((py + 0.5) - P.cy) / P.focal;
      for (let px = x0; px <= x1; px++) {
        const sx = ortho ? (px + 0.5 - P.cx) / P.S : (px + 0.5 - P.cx) / P.focal;
        let inside = true;
        let minDist = Infinity;              // 到最近边的屏幕距离(px) —— 用于边缘暗化
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const e = (b.x - a.x) * (py + 0.5 - a.y) - (b.y - a.y) * (px + 0.5 - a.x);
          if (sgn * e < 0) { inside = false; break; }
          const d = (sgn * e) / edgeLen[i];
          if (d < minDist) minDist = d;
        }
        if (!inside) continue;
        let dist;
        if (ortho) {
          /* 正交: 深度 = 沿视线方向的前后距离。射线方向恒为 f,
             由「平面方程」解出交点后 depth = dot(p-eye, f)。
             该式对 (sx,sy) 是**仿射**的 —— 所以按屏幕坐标线性插值仍然精确。 */
          if (Math.abs(dnF) < 1e-9) continue;
          dist = (A - sx * dnR - sy * dnU) / dnF;
          if (dist <= 0) continue;
        } else {
          const den = dnF + sx * dnR + sy * dnU;
          if (Math.abs(den) < 1e-9) continue;
          const t = A / den;
          if (t <= 0) continue;
          dist = t * Math.sqrt(1 + sx * sx + sy * sy);
        }
        const idx = py * W + px;
        if (dist < depth[idx]) {
          depth[idx] = dist;
          // 边缘暗化: 面片边缘一圈压暗, 近似倒角/环境光遮蔽。
          //   没有它时两个同色面片贴在一起是一整块平色, 箱与箱的界线
          //   只剩一条 1px 棱线, 缩小后根本看不出哪块是哪块。
          const ao = 1 - 0.30 * clamp(1 - minDist / 5.0, 0, 1);
          color[idx] = u32(Math.round((col & 255) * ao),
                            Math.round(((col >> 8) & 255) * ao),
                            Math.round(((col >> 16) & 255) * ao));
          ids[idx] = id;
        }
      }
    }
  }
  /* 棱线: 沿投影线段逐像素走, 每步按到线段的距离做覆盖率混合(抗锯齿),
     再与深度缓冲比较 —— 被前面的东西挡住的棱不画。
     旧版沿棱每 2px 撒一个点(虚线), 且与面片交替绘制(公共棱被后画的面盖掉)。 */
  const EDGE_RGB = [46, 50, 54];
  const EDGE_TOL = 2.0;          // 棱线允许比可见面深 2mm(共面相邻件正好落在容差内)
  function drawBoxEdges(b, cs, P, color, depth, W, H, ssaa) {
    const half = ssaa > 1 ? 1.0 : 0.5;      // 线半宽(像素): 超采样时画粗一倍, 降采样后约 1px
    for (const e of EDGES) {
      const a = cs[e[0]], c = cs[e[1]];
      const pa = projectPoint(a, P), pc = projectPoint(c, P);
      if (!pa || !pc) continue;
      drawEdgeSeg(a, c, pa, pc, P, color, depth, W, H, half);
    }
  }
  function drawEdgeSeg(a3, c3, pa, pc, P, color, depth, W, H, half) {
    const dx = pc.x - pa.x, dy = pc.y - pa.y;
    const len = Math.hypot(dx, dy);
    if (!(len > 0.02)) return;
    const steps = Math.max(1, Math.ceil(len));
    const ex = P.eye.x, ey = P.eye.y, ez = P.eye.z;
    const ortho = !!P.ortho;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = pa.x + dx * t, y = pa.y + dy * t;
      const qx = a3.x + (c3.x - a3.x) * t;
      const qy = a3.y + (c3.y - a3.y) * t;
      const qz = a3.z + (c3.z - a3.z) * t;
      // 深度口径必须与 z-buffer 一致: 正交用「沿视线方向的前后距离」, 透视用「到相机的直线距离」
      const d3 = ortho
        ? (qx - ex) * P.b.f.x + (qy - ey) * P.b.f.y + (qz - ez) * P.b.f.z
        : Math.sqrt((qx - ex) * (qx - ex) + (qy - ey) * (qy - ey) + (qz - ez) * (qz - ez));
      const ix = Math.floor(x), iy = Math.floor(y);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const px = ix + ox, py = iy + oy;
          if (px < 0 || py < 0 || px >= W || py >= H) continue;
          const cov = half + 0.5 - Math.hypot(px + 0.5 - x, py + 0.5 - y);
          if (cov <= 0) continue;
          const idx = py * W + px;
          if (d3 > depth[idx] + EDGE_TOL) continue;    // 被挡住的棱不画
          color[idx] = mixU32(color[idx], EDGE_RGB, cov > 1 ? 1 : cov);
        }
      }
    }
  }
  /* 颜色混合(按覆盖率) */
  function mixU32(dst, rgb, a) {
    const dr = dst & 255, dg = (dst >> 8) & 255, db = (dst >> 16) & 255;
    return u32(Math.round(dr + (rgb[0] - dr) * a),
               Math.round(dg + (rgb[1] - dg) * a),
               Math.round(db + (rgb[2] - db) * a));
  }
  /* ------------------------------ 拾取 ------------------------------ */
  /* 与光栅化无关的独立实现(射线-AABB), 用来做拾取与遮挡校验 */
  function rayPick(scene, cam, W, H, px, py, unit) {
    const P = frameParams(scene, cam, W, H, unit);
    let o, d;
    if (P.ortho) {
      // 正交: 平行射线, 起点退到场景之外
      const R = orthoRay(P, px, py, P.dist + scene.radius * 3 + 1000);
      o = R.o; d = R.d;
    } else {
      const sx = (px - P.cx) / P.focal, sy = -((py) - P.cy) / P.focal;
      o = P.eye;
      d = v3(P.b.f.x + P.b.r.x * sx + P.b.u.x * sy,
             P.b.f.y + P.b.r.y * sx + P.b.u.y * sy,
             P.b.f.z + P.b.r.z * sx + P.b.u.z * sy);
    }
    let best = -1, bestT = Infinity;
    for (const b of scene.boxes) {
      if (b.kind !== 'item') continue;
      // 相机已经在这个件里面: 光栅化会把它的六个面全当背面跳过(看不见),
      // 拾取若还返回它, 就会出现「点空气选中一个看不见的件」。两边口径必须一致。
      // (正交没有"相机在件内"这回事 —— 视线来自无穷远, 所有件都可见)
      if (!P.ortho && insideBox(P.eye, b)) continue;
      const t = rayBox(o, d, b);
      if (t != null && t < bestT) { bestT = t; best = b.id; }
    }
    return best;
  }
  function insideBox(p, b) {
    return p.x > b.x && p.x < b.x + b.l && p.y > b.y && p.y < b.y + b.w && p.z > b.z && p.z < b.z + b.h;
  }
  function rayBox(o, d, b) {
    let tmin = 0, tmax = Infinity;
    const lo = [b.x, b.y, b.z], hi = [b.x + b.l, b.y + b.w, b.z + b.h];
    const ov = [o.x, o.y, o.z], dv = [d.x, d.y, d.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dv[i]) < 1e-12) {
        if (ov[i] < lo[i] || ov[i] > hi[i]) return null;
      } else {
        let t1 = (lo[i] - ov[i]) / dv[i], t2 = (hi[i] - ov[i]) / dv[i];
        if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return null;
      }
    }
    return tmin > 0 ? tmin : (tmax > 0 ? tmax : null);
  }

  /* draw.js 的引用: 浏览器里 index.html 先加载 draw.js, window.装箱Draw 已就位;
     node 自测里由测试注入 globalThis.装箱Draw。
     唯一件号(柜号-圈号-件序)的口径只有 draw.js 一处实现 —— 这里不另算一套,
     否则三维视图的件号会与明细表页/坐标 CSV 对不上。 */
  function drawApi() {
    const g = (typeof globalThis !== 'undefined') ? globalThis : null;
    return (g && g.装箱Draw) ? g.装箱Draw : null;
  }

  /* ------------------------------ 视图组件 ------------------------------ */
  /* root 里生成整套界面: 工具条 + 画布 + 浮层提示 */
  function View3D(root, opts) {
    opts = opts || {};
    this.root = root;
    this.opts = opts;
    this.containers = [];        // [{ tag, items:[{x,y,z,l,w,h,seq,...}] }]
    this.C = null;
    this.cur = 0;
    this.colorMode = 'pack';
    this.showSeq = true;
    this.showFrame = true;
    this.cam = new Camera();
    this.selId = -1;
    this.hover = -1;
    this.dragging = false;
    this._moved = 0;
    this._img = null;
    this._scene = null;
    this._fitDirty = true;      // 需要重新拟合相机距离
    this._fitRef = null;         // 取景基准距离(自由旋转期间锁定, 模型不会忽大忽小)
    this._fitPreset = false;     // 预设视角模式: 精确取景; 开始拖动即退出
    this._fineT = null;          // 补清晰帧的定时器
    this._ptrs = new Map();      // pointerId -> {x,y}: 多点触控状态
    this._dpr = 1;               // 设备像素比
    this._cssW = 0; this._cssH = 0;   // 画布的 CSS 像素尺寸
    this._buildDom();
    this._bind();
    this._watchResize();
  }

  /* 画布尺寸变化(面板由隐藏变为显示、窗口缩放、系统缩放比变化)时重画。
     只靠 window.resize 不够: display:none → block 不会触发 resize 事件。 */
  View3D.prototype._watchResize = function () {
    if (typeof ResizeObserver === 'undefined') return;
    const self = this;
    let t = null;
    try {
      this._ro = new ResizeObserver(() => {
        if (t) clearTimeout(t);
        t = setTimeout(() => self.render(false), 60);
      });
      this._ro.observe(this.canvas);
    } catch (e) { this._ro = null; }
  };

  View3D.prototype._buildDom = function () {
    this.root.className = 'v3d sec noprint';
    this.root.innerHTML =
      '<div class="v3d-head"><b>三维装载视图</b>' +
      '<span class="hint">拖动旋转 · 滚轮/双指捏合缩放 · 双指拖动平移 · 点击看件信息 · 双击复位</span></div>' +
      '<div class="v3d-bar">' +
      '<div class="v3d-tabs"></div><span class="spacer" style="flex:1"></span>' +
      '<select class="v3d-sel" title="着色方式">' +
      '<option value="pack">按包装着色</option>' +
      '<option value="seq">按序号着色</option>' +
      '<option value="mono">单色</option></select>' +
      '<label class="chk" title="在箱体上标出与工程图一致的序号"><input type="checkbox" class="v3d-seq" checked> 序号</label>' +
      '<label class="chk" title="显示载具轮廓(柜体棱线 / 车板)"><input type="checkbox" class="v3d-frame" checked> 框架</label>' +
      '<span class="v3d-proj" title="当前视角与投影方式(正交=平行投影, 柜体长边严格平行)" style="font-size:12px;padding:2px 8px;border:1px solid #b9bec4;border-radius:3px;background:#fff;color:#22262a;white-space:nowrap"></span>' +
      '<button class="btn v3d-iso" title="等轴测视角">等轴</button>' +
      '<button class="btn v3d-top" title="从上方俯视">俯视</button>' +
      '<button class="btn v3d-front" title="从柜门端正视">正视</button>' +
      '<button class="btn v3d-side" title="从侧面看">侧视</button>' +
      '<button class="btn v3d-out" title="缩小">－</button>' +
      '<button class="btn v3d-in" title="放大">＋</button>' +
      '<button class="btn v3d-reset" title="回到初始视角与缩放">复位</button>' +
      '<button class="btn v3d-png" title="导出当前视图 PNG">导出 PNG</button>' +
      '</div>' +
      '<div class="v3d-stage"><canvas class="v3d-canvas"></canvas><div class="v3d-tip"></div></div>' +
      '<div class="v3d-info"></div>';
    this.canvas = this.root.querySelector('.v3d-canvas');
    this.tip = this.root.querySelector('.v3d-tip');
    this.tabsEl = this.root.querySelector('.v3d-tabs');
    this.infoEl = this.root.querySelector('.v3d-info');
    this.projEl = this.root.querySelector('.v3d-proj');
    this.ctx = this.canvas.getContext('2d');
    this._viewName = 'iso';
    this._updateProjLabel();
    this._syncTabs();
  };

  View3D.prototype._bind = function () {
    const cv = this.canvas, self = this;
    let px = 0, py = 0, pan = false;
    const ptrs = new Map();      // pointerId -> {x, y}  屏幕坐标(px)
    let pinch = null;            // 双指捏合状态 {d0, anchor}
    let pinched = false;         // 本次手势是否发生过双指(用于抑制误点击)
    const startPinch = () => {
      const r = cv.getBoundingClientRect();
      const it = [...ptrs.values()];
      const a = it[0], b = it[1];
      const d0 = Math.hypot(a.x - b.x, a.y - b.y);
      const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
      pinch = {
        d0: d0 > 1 ? d0 : 1,
        anchor: pinchAnchor(self.scene(), self.cam, r.width, r.height, mx, my)
      };
    };
    cv.addEventListener('pointerdown', e => {
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* 合成事件可能无有效指针 */ }
      if (ptrs.size === 1) {
        self.dragging = true; self._moved = 0; pinched = false;
        self._freeRotate();
        px = e.clientX; py = e.clientY;
        pan = e.shiftKey || e.button === 2 || e.button === 1;
      } else if (ptrs.size === 2) {
        // 第二根手指落下 -> 进入双指捏合(缩放 + 平移)
        self._fitPreset = false;
        // 锁定当前取景基准: 退出预设取景时若基准变了, 画面会突然缩放一下
        if (self.cam.fitDist > 0) self._fitRef = self.cam.fitDist;
        pinched = true;
        // 双指期间仍标记为「交互中」: 不画序号圈、不补 2× 清晰帧(手机上更跟手)
        self.dragging = true;
        startPinch();
      }
    });
    cv.addEventListener('pointermove', e => {
      const rec = ptrs.get(e.pointerId);
      if (rec) { rec.x = e.clientX; rec.y = e.clientY; }
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      if (pinch && ptrs.size >= 2) {
        // 双指: 手指间距比 -> 缩放; 中点位移 -> 平移; 锚点始终跟住中点
        const it = [...ptrs.values()];
        const a = it[0], b = it[1];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const cmx = (a.x + b.x) / 2 - r.left, cmy = (a.y + b.y) / 2 - r.top;
        const sol = pinchSolve(pinch.anchor, cmx, cmy, d, pinch.d0);
        self.cam.zoom = sol.zoom;
        self.cam.panX = sol.panX; self.cam.panY = sol.panY;
        self.render(true); self._renderSoon();
        return;
      }
      if (self.dragging && ptrs.size === 1) {
        const dx = e.clientX - px, dy = e.clientY - py;
        px = e.clientX; py = e.clientY;
        self._moved += Math.abs(dx) + Math.abs(dy);
        if (pan) {
          self.cam.panX += dx; self.cam.panY += dy;
        } else {
          self.cam.az -= dx * 0.008;
          self.cam.el = clamp(self.cam.el + dy * 0.006, -1.45, 1.45);
        }
        self.render(true); self._renderSoon();
      } else if (!self.dragging) {
        self._hoverAt(mx, my);
      }
    });
    const end = e => {
      const hadPinch = !!pinch;
      ptrs.delete(e.pointerId);
      if (hadPinch) {
        // 双指手势结束: 不能当成「点击选中」, 也不能让剩下的手指突然跳一下
        pinch = null;
        if (ptrs.size >= 2) { startPinch(); }
        else if (ptrs.size === 1) {
          const only = [...ptrs.values()][0];
          px = only.x; py = only.y;      // 重新锚定, 避免视角跳变
          pan = false;
          self.dragging = true;
        } else {
          self.dragging = false;
        }
        self.render(true); self._renderSoon();
        return;
      }
      if (!self.dragging) return;
      self.dragging = false;
      if (!pinched && self._moved < 4) {
        const r = cv.getBoundingClientRect();
        self._clickAt(e.clientX - r.left, e.clientY - r.top);
      }
      self.render(true); self._renderSoon();
    };
    cv.addEventListener('pointerup', end);
    // 取消(系统手势打断等)不是点击: 旧版与 pointerup 共用一个处理函数, 会误选中一件
    cv.addEventListener('pointercancel', e => {
      ptrs.delete(e.pointerId); pinch = null;
      self.dragging = false; self.render(true); self._renderSoon();
    });
    // 悬停只在 DOM 提示框里显示, 画布上不画高亮 -> 不必重绘(旧版每次鼠标移动都重画一遍, 很费)
cv.addEventListener('pointerleave', () => { self.hover = -1; self._hideTip(); });
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      self.cam.zoom = clamp(self.cam.zoom * f, 0.25, 12);
      self.render(true); self._renderSoon();
    }, { passive: false });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('dblclick', () => { self.resetView(); });
    this.root.querySelector('.v3d-in').addEventListener('click', () => { self.cam.zoom = clamp(self.cam.zoom * 1.25, 0.25, 12); self.render(true); self._renderSoon(); });
    this.root.querySelector('.v3d-out').addEventListener('click', () => { self.cam.zoom = clamp(self.cam.zoom / 1.25, 0.25, 12); self.render(true); self._renderSoon(); });
    this.root.querySelector('.v3d-reset').addEventListener('click', () => { self.resetView(); });
    this.root.querySelector('.v3d-iso').addEventListener('click', () => { self.setView('iso'); });
    this.root.querySelector('.v3d-top').addEventListener('click', () => { self.setView('top'); });
    this.root.querySelector('.v3d-front').addEventListener('click', () => { self.setView('front'); });
    this.root.querySelector('.v3d-side').addEventListener('click', () => { self.setView('side'); });
    this.root.querySelector('.v3d-png').addEventListener('click', () => { self.exportPng(); });
    this.root.querySelector('.v3d-sel').addEventListener('change', e => { self.colorMode = e.target.value; self._scene = null; self.render(false); });
    this.root.querySelector('.v3d-seq').addEventListener('change', e => { self.showSeq = e.target.checked; self.render(false); });
    this.root.querySelector('.v3d-frame').addEventListener('change', e => { self.showFrame = e.target.checked; self._scene = null; self.render(false); });
  };

  View3D.prototype.setData = function (containers, C) {
    this.containers = containers || [];
    this.C = C || null;
    this._scene = null;
    this._fitDirty = true;
    this._fitPreset = false;
    if (this.cur >= this.containers.length) this.cur = 0;
    this.selId = -1;
    this.resetView(true);
    this._syncTabs();
    this.render(false);
  };
  View3D.prototype.setContainer = function (i) {
    if (i < 0 || i >= this.containers.length) return;
    this.cur = i;
    this.selId = -1;
    this._scene = null;
    this._fitDirty = true;
    this._fitPreset = false;
    this.resetView(true);
    this._syncTabs();
    this.render(false);
  };
  View3D.prototype._syncTabs = function () {
    if (!this.tabsEl) return;
    const self = this;
    this.tabsEl.innerHTML = this.containers.map((c, i) =>
      '<button class="btn v3d-tab' + (i === self.cur ? ' on' : '') + '" data-i="' + i + '">' +
      esc(c.tag) + '</button>').join('');
    this.tabsEl.querySelectorAll('.v3d-tab').forEach(b =>
      b.addEventListener('click', () => self.setContainer(+b.dataset.i)));
  };
  View3D.prototype.resetView = function (silent) {
    this.cam = new Camera();
    if (this.C) { this.cam.tx = this.C.L / 2; this.cam.ty = this.C.W / 2; this.cam.tz = this.C.H / 2; }
    this._fitDirty = true;
    this._fitPreset = false;
    this._viewName = 'iso';
    this._updateProjLabel();
    if (!silent) this.render(false);
  };
  /* 预设视角: 俯视/正视/侧视用**正交**(平行)投影 —— 柜体长边在屏幕上严格平行,
     能直接对尺寸; 等轴保持透视(要空间感)。
     俯视取 el=90°(真正的正上方): 正交下柜长横向铺开, 柜门端在左、+y 向上 ——
     与工程图俯视图完全同向, 且柜宽方向没有任何透视缩短。 */
  View3D.prototype.setView = function (kind) {
    const c = this.cam;
    if (kind === 'iso') { c.az = 0.72; c.el = 0.40; c.ortho = false; }
    else if (kind === 'top') { c.az = Math.PI / 2; c.el = Math.PI / 2; c.ortho = true; }
    else if (kind === 'front') { c.az = 0; c.el = 0; c.ortho = true; }
    else if (kind === 'side') { c.az = Math.PI / 2; c.el = 0; c.ortho = true; }
    c.panX = 0; c.panY = 0;
    this._fitPreset = true;       // 预设视角按该朝向精确取景(模型正好装满画面)
    this._viewName = kind;
    this._updateProjLabel();
    this.render(false);
  };
  /* 用户开始拖动 → 退出预设视角: 回到自由旋转基准比例, 并退回透视。
     正交只服务于预设视角(俯视/正视/侧视) —— 自由旋转时再是正交,
     会让人以为模型被"拉歪"了, 也读不出空间感。 */
  View3D.prototype._freeRotate = function () {
    this._fitPreset = false;
    if (this.cam.ortho) { this.cam.ortho = false; this._viewName = null; this._updateProjLabel(); }
  };
  /* 当前视角与投影方式的中文标注 —— 一眼知道现在看的是正交还是透视 */
  View3D.prototype._updateProjLabel = function () {
    if (!this.projEl) return;
    const c = this.cam;
    let name, proj;
    if (c.ortho) {
      proj = '正交投影';
      if (c.el > 0.9) name = '俯视';
      else if (Math.abs(c.az) < 0.12 || Math.abs(Math.abs(c.az) - Math.PI) < 0.12) name = '正视';
      else if (Math.abs(Math.abs(c.az) - Math.PI / 2) < 0.12) name = '侧视';
      else name = '轴测';
    } else {
      proj = '透视';
      name = this._viewName === 'iso' ? '等轴' : '自由旋转';
    }
    this.projEl.textContent = name + ' · ' + proj;
  };

  /* 交互中用快渲染, 停手 160ms 后补一张 2× 超采样的清晰帧 */
  View3D.prototype._renderSoon = function () {
    const self = this;
    if (this._fineT) clearTimeout(this._fineT);
    this._fineT = setTimeout(() => {
      self._fineT = null;
      if (!self.dragging) self.render(false);      // 还在拖动就别补清晰帧(免得卡)
      else self._renderSoon();                     // 拖动结束后再补
    }, 160);
  };

  View3D.prototype.scene = function () {
    if (this._scene) return this._scene;      // 悬停/点击每次都重建场景太浪费, 数据或着色变了才失效
    const cur = this.containers[this.cur];
    const items = cur ? cur.items : [];
    this._scene = buildScene({
      container: this.C || { L: 1000, W: 1000, H: 1000, type: 'container' },
      items: items,
      colorMode: this.colorMode,
      showFrame: this.showFrame
    });
    this._scene.pieceIds = this._pieceIdMap();
    return this._scene;
  };

  /* 唯一件号: 交给 draw.js 的 pieceIdMap 算(圈号口径同源), 这里只负责把
     三维视图的件信息还原成 pieceIdMap 需要的 plan 形状。 */
  View3D.prototype._pieceIdMap = function () {
    const D = drawApi();
    if (!D || !D.pieceIdMap) return null;
    const cur = this.containers[this.cur];
    if (!cur || !cur.items || !cur.items.length) return null;
    const plan = cur.items.map(it => ({
      pkg: { uid: it.uid, name: it.name, spec: it.spec, packType: it.packType, gross: it.gross },
      x: it.x, y: it.y, z: it.z, l: it.l, w: it.w, h: it.h
    }));
    try { return D.pieceIdMap(plan, cur.tag); } catch (e) { return null; }
  };

  View3D.prototype._clear = function () {
    const cv = this.canvas;
    if (cv && cv.width && cv.height) this.ctx.clearRect(0, 0, cv.width, cv.height);
    this._img = null;
    this._hideTip();
    if (this.infoEl) this.infoEl.innerHTML = '';
  };

  /* fast=true: 1× 快渲染(拖动/连续交互用); fast=false: 2× 超采样的清晰帧(抗锯齿)。 */
  View3D.prototype.render = function (fast) {
    const cv = this.canvas;
    if (!this.C || !this.containers.length) { this._clear(); return; }
    const rect = cv.getBoundingClientRect();
    // 面板还隐藏着(display:none)时拿不到尺寸: 绝不能按兜底值 240×180 去改画布,
    // 否则面板显示后会把一张小图拉伸得糊成一片 —— 而「显示」本身不会触发 resize 事件。
    if (!(rect.width > 0 && rect.height > 0)) return;
    /* 手机高分屏(dpr 2~3)上, 若画布只按 CSS 像素出图, 浏览器会把小图放大 -> 糊成一片。
       故按设备像素出图(dpr 上限 2, 再高纯属浪费); 但取景/拾取/平移一律用 CSS 像素,
       这样同一套逻辑在电脑与手机上口径完全一致。 */
    const cssW = Math.max(240, Math.round(rect.width));
    const cssH = Math.max(180, Math.round(rect.height));
    let dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
    // 设备像素总数封顶 120 万: 高分屏大画布再翻倍会明显拖慢拖动(纯软件光栅)
    const MAX_DEV_PX = 1200000;
    if (cssW * cssH * dpr * dpr > MAX_DEV_PX) dpr = Math.max(1, Math.sqrt(MAX_DEV_PX / (cssW * cssH)));
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    if (cv.width !== W || cv.height !== H) {
      cv.width = W; cv.height = H; this._img = null; this._fitDirty = true;
    }
    this._cssW = cssW; this._cssH = cssH; this._dpr = dpr;
    const scene = this.scene();
    this._fit(scene, cssW, cssH);        // 取景按 CSS 像素(与分辨率无关)
    const ssaa = fast ? 1 : (dpr > 1.2 ? 1 : 2);   // 高分屏已有足够像素, 不再叠加超采样
    const res = rasterize(scene, this.cam, W, H, { showFrame: this.showFrame, ssaa: ssaa, dpr: dpr });
    if (!this._img) this._img = this.ctx.createImageData(W, H);
    new Uint32Array(this._img.data.buffer).set(res.color);
    this.ctx.putImageData(this._img, 0, 0);
    this._overlay(scene, res, W, H);
    this._info(scene);
  };

  /* 相机距离自适应: 让载具正好装进画布(留边距), 缩放按钮在这个基准上乘除 */
  View3D.prototype._fit = function (scene, W, H) {
    const cam = this.cam;
    const C = scene.container;
    const corners = [];
    for (const x of [0, C.L]) for (const y of [0, C.W]) for (const z of [0, C.H]) corners.push({ x: x, y: y, z: z });
    /* 拟合的是「zoom=1 时刚好装进画布」的基准距离, 缩放是在这个基准上乘除的。
       旧版直接拿当前 zoom 去拟合 —— 每帧都把缩放抵消掉, 滚轮与 ＋/－ 看起来毫无反应
       (实测 zoom=1.12~12 时有效相机距离恒为 14231 mm)。故拟合期间必须把 zoom 临时置 1。 */
    const zoom = cam.zoom;
    let dist = cam.fitDist > 0 ? cam.fitDist : scene.radius * 2.55;
    let req = dist;
    try {
      cam.zoom = 1;
      for (let it = 0; it < 10; it++) {
        const save = cam.fitDist;
        cam.fitDist = dist;
        const P = frameParams(scene, cam, W, H);
        cam.fitDist = save;
        let maxX = 0, maxY = 0, bad = false;
        for (const c of corners) {
          const vx = c.x - P.eye.x, vy = c.y - P.eye.y, vz = c.z - P.eye.z;
          const z = vx * P.b.f.x + vy * P.b.f.y + vz * P.b.f.z;
          if (z <= 1) { bad = true; break; }
          const xr = vx * P.b.r.x + vy * P.b.r.y + vz * P.b.r.z;
          const yr = vx * P.b.u.x + vy * P.b.u.y + vz * P.b.u.z;
          const sx = Math.abs(xr / z), sy = Math.abs(yr / z);
          if (sx > maxX) maxX = sx;
          if (sy > maxY) maxY = sy;
        }
        if (bad) break;
        const limX = (W / 2 - 26) / P.focal, limY = (H / 2 - 26) / P.focal;
        const k = Math.max(maxX / limX, maxY / limY);
        if (!isFinite(k) || k <= 0) break;
        if (Math.abs(k - 1) < 0.01) { req = dist; break; }
        dist *= Math.pow(k, 0.85);
        req = dist;
      }
    } finally {
      cam.zoom = zoom;      // 中途抛错也不能把缩放钉死在 1
    }
    /* 取景规则:
       · 基准距离 _fitRef: 在「取景基准」确定时(数据/换柜/画布尺寸/预设视角/复位)定下;
       · 自由旋转时**不**重新取景 —— 旧版每帧按当前朝向重新拟合, 柜长在屏幕上的投影宽度
         随方位角在 7.9~12.0 m 之间摆动(差 1.68 倍), 于是模型转一圈像在呼吸,
         看着像莫名缩放。现在只改方位角时相机距离保持不动(物体在原地转, 像 CAD);
       · 但当前朝向若确实装不下(比如俯视时载具在屏幕上变长), 就把相机往后拉;
         拉回来时又回到基准距离 —— 不会越拉越远, 也不会忽大忽小。 */
    if (this._fitDirty || this._fitRef == null) {
      this._fitRef = req;
      this._fitDirty = false;
    }
    // 预设视角: 精确取景(模型正好装满画面); 自由旋转: 锁定基准距离, 只在装不下时拉远。
    // 一旦开始拖动就退出预设模式, 回到基准比例(否则俯视后再拖动, 模型会一直缩得很小)。
    cam.fitDist = this._fitPreset ? req : Math.max(this._fitRef, req);
  };

  /* 叠加层: 序号圈号 / 选中高亮 / 柜门端标记 —— 画在像素缓冲之上 */
  View3D.prototype._overlay = function (scene, res, W, H) {
    const dpr = this._dpr || 1;
    const ctx = this.ctx, P = frameParams(scene, this.cam, W, H, dpr);
    const occ = {};
    const items = scene.boxes.filter(b => b.kind === 'item');
    if (this.showSeq && !this.dragging) {
      ctx.font = '600 ' + (11 * dpr).toFixed(1) + 'px "Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const b of items) {
        if (!b.seq) continue;
        const wp = v3(b.x + b.l / 2, b.y + b.w / 2, b.z + b.h);
        const p = projectPoint(wp, P);
        if (!p) continue;
        const px = Math.round(p.x), py = Math.round(p.y);
        if (px < 8 * dpr || py < 8 * dpr || px >= W - 8 * dpr || py >= H - 8 * dpr) continue;
        if (res.ids[py * W + px] !== b.id) continue;      // 被别的件挡住就不标
        const key = (px >> 3) + '_' + (py >> 3);
        if (occ[key]) continue;                          // 粗粒度去重, 避免糊成一片
        occ[key] = 1;
        ctx.beginPath();
        ctx.arc(px, py, 8.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.lineWidth = 1.2 * dpr; ctx.strokeStyle = '#22262a'; ctx.stroke();
        ctx.fillStyle = '#22262a';
        ctx.fillText(String(b.seq), px, py + 0.5 * dpr);
      }
    }
    // 选中件: 顶面轮廓 + 高亮
    const sel = items.find(b => b.id === this.selId);
    if (sel) {
      const cs = [
        v3(sel.x, sel.y, sel.z + sel.h), v3(sel.x + sel.l, sel.y, sel.z + sel.h),
        v3(sel.x + sel.l, sel.y + sel.w, sel.z + sel.h), v3(sel.x, sel.y + sel.w, sel.z + sel.h)
      ].map(p => projectPoint(p, P));
      if (cs.every(p => p)) {
        ctx.beginPath();
        ctx.moveTo(cs[0].x, cs[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(cs[i].x, cs[i].y);
        ctx.closePath();
        ctx.lineWidth = 2 * dpr; ctx.strokeStyle = '#b4551f'; ctx.stroke();
      }
    }
    // 柜门端标记
    if (this.C && this.C.type !== 'flatbed') {
      const wp = v3(-this.C.L * 0.045, this.C.W / 2, this.C.H * 0.42);
      const p = projectPoint(wp, P);
      if (p && p.x > 0 && p.x < W && p.y > 0 && p.y < H) {
        ctx.font = '600 ' + (11 * dpr).toFixed(1) + 'px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(246,246,243,.9)';
        ctx.strokeText('柜门端', p.x, p.y);
        ctx.fillStyle = '#b4551f';
        ctx.fillText('柜门端', p.x, p.y);
      }
    }
  };

  View3D.prototype._info = function (scene) {
    const cur = this.containers[this.cur];
    const items = cur ? cur.items : [];
    const kinds = {};
    items.forEach(it => { kinds[it.packType || '其他'] = (kinds[it.packType || '其他'] || 0) + 1; });
    // 按序号着色时颜色代表的是序号而不是包装, 再按包装画色块就是错的图例 —— 此时不给色块。
    const swatch = this.colorMode === 'seq' ? '' : (c) =>
      '<i style="background:rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')"></i>';
    const chips = Object.keys(kinds).map(k => {
      const c = baseColorOf({ packType: k, seq: 1 }, this.colorMode);
      return '<span class="v3d-chip">' + (swatch ? swatch(c) : '') + esc(k) + ' ' + kinds[k] + ' 件</span>';
    }).join('');
    // 选中件: 件号 + 圈号(件面标注仍用圈号, 与工程图一致)
    const selBox = scene.boxes.find(b => b.id === this.selId);
    let selHtml = '';
    if (selBox) {
      const pid = (scene.pieceIds && selBox.uid != null) ? scene.pieceIds.get(selBox.uid) : null;
      selHtml = '<br><b>选中</b> 件号 ' + (pid ? esc(pid.id) : '—') +
        ' · 圈号 ' + (selBox.seq || '—') + ' · ' + esc(selBox.name) +
        (selBox.spec ? ' ' + esc(selBox.spec) : '') +
        ' · ' + selBox.l + '×' + selBox.w + '×' + selBox.h + ' mm';
    }
    this.infoEl.innerHTML = (cur ? ('<b>' + esc(cur.tag) + '</b> · 共 ' + items.length + ' 件 · ') : '') +
      chips + selHtml + '<span class="hint">三维视图仅供现场核对，不参与工程图与 PDF 输出。</span>';
  };

  View3D.prototype._hoverAt = function (mx, my) {
    if (!this.C || !this.containers.length) return;
    const scene = this.scene();
    // 拾取一律在 CSS 像素空间进行(与渲染分辨率无关, 手机与电脑口径一致)
    const W = this._cssW || this.canvas.width, H = this._cssH || this.canvas.height;
    const id = rayPick(scene, this.cam, W, H, mx, my);
    if (id !== this.hover) this.hover = id;      // 悬停不改画面, 不必重绘
    if (id < 0) { this._hideTip(); return; }
    const b = scene.boxes.find(x => x.id === id);
    if (!b) { this._hideTip(); return; }
    // 悬停信息: 件号(唯一件号) + 圈号(与工程图一致) + 尺寸/位置
    const pid = (scene.pieceIds && b.uid != null) ? scene.pieceIds.get(b.uid) : null;
    this.tip.innerHTML = '<b>' + (b.seq ? b.seq + ' · ' : '') + esc(b.name) + '</b>' +
      (b.spec ? ' ' + esc(b.spec) : '') +
      (pid ? '<br>件号 ' + esc(pid.id) + ' · 圈号 ' + pid.seq : '') +
      '<br>' + b.l + ' × ' + b.w + ' × ' + b.h + ' mm · ' + esc(b.packType) +
      '<br>起点 ' + b.x + ' / ' + b.y + ' / ' + b.z + ' mm · 毛重 ' + b.gross + ' kg';
    this.tip.style.display = 'block';
    const r = this.canvas.getBoundingClientRect();
    const tw = 210;
    let left = mx + 14, top = my + 12;
    if (left + tw > r.width) left = mx - tw - 10;
    if (top + 74 > r.height) top = r.height - 78;
    this.tip.style.left = Math.max(4, left) + 'px';
    this.tip.style.top = Math.max(4, top) + 'px';
  };
  View3D.prototype._hideTip = function () { if (this.tip) this.tip.style.display = 'none'; };
  View3D.prototype._clickAt = function (mx, my) {
    if (!this.C || !this.containers.length) return;
    const scene = this.scene();
    const id = rayPick(scene, this.cam, this._cssW || this.canvas.width, this._cssH || this.canvas.height, mx, my);
    this.selId = id;
    this.render(true); this._renderSoon();
  };
  View3D.prototype.exportPng = function () {
    const tag = (this.containers[this.cur] || {}).tag || 'view';
    const a = document.createElement('a');
    a.download = '三维装载视图_' + tag + '.png';
    a.href = this.canvas.toDataURL('image/png');
    a.click();
  };
  return { Camera: Camera, View3D: View3D, buildScene: buildScene, rasterize: rasterize,
           rayPick: rayPick, projectPoint: projectPoint, frameParams: frameParams,
           baseColorOf: baseColorOf, shadeColor: shadeColor, u32: u32, esc: esc,
           downsample: downsample, pinchAnchor: pinchAnchor, pinchSolve: pinchSolve,
           rayDepth: rayDepth };
});
