/* test_view3d.js —— 三维视图模块自测 (node, 无浏览器)
 *  1) 遮挡正确性: z-buffer 光栅结果 vs 独立实现的射线-AABB 逐像素比对
 *  2) 拾取正确性: 可见件投影中心处拾取应命中该件
 *  3) 投影基本性质
 *  4) 序号口径: 与工程图同一套 (draw.js kindSeqMap)
 *  5) 性能: 200 件一柜的光栅耗时
 */
'use strict';
const V = require('./view3d.js');
const D = require('./draw.js');

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log('  [PASS] ' + name + (extra ? '  ' + extra : ''));
  else { fails++; console.log('  [FAIL] ' + name + (extra ? '  ' + extra : '')); }
}

/* ---------- 造场景 ---------- */
function makeItems(n, L, W, H) {
  const items = [];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < n; i++) {
    const l = 200 + Math.floor(rnd() * 1400);
    const w = 200 + Math.floor(rnd() * 900);
    const h = 200 + Math.floor(rnd() * 900);
    const x = Math.floor(rnd() * Math.max(1, L - l));
    const y = Math.floor(rnd() * Math.max(1, W - w));
    const z = Math.floor(rnd() * Math.max(1, H - h));
    items.push({
      x: x, y: y, z: z, l: l, w: w, h: h, seq: i + 1,
      packType: ['木箱', '铁托', '纸箱'][i % 3],
      name: '件' + (i + 1), spec: 'S' + i, gross: 100 + i, uid: 'u' + i
    });
  }
  return items;
}
const L = 12032, W = 2352, H = 2698;
const items = makeItems(60, L, W, H);
const scene = V.buildScene({ container: { L: L, W: W, H: H, type: 'container' }, items: items, showFrame: false });

/* ---------- 独立实现的射线-AABB(不依赖 view3d.js) ---------- */
function hit(ox, oy, oz, dx, dy, dz, b) {
  const lo = [b.x, b.y, b.z], hi = [b.x + b.l, b.y + b.w, b.z + b.h];
  const ov = [ox, oy, oz], dv = [dx, dy, dz];
  let tmin = -Infinity, tmax = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dv[i]) < 1e-12) {
      if (ov[i] < lo[i] || ov[i] > hi[i]) return null;
    } else {
      let t1 = (lo[i] - ov[i]) / dv[i], t2 = (hi[i] - ov[i]) / dv[i];
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : tmax;
}

console.log('=== 三维视图模块自测 ===');
console.log('-- 1) 遮挡: z-buffer vs 独立射线法 --');
const VW = 240, VH = 160;
const angles = [[-0.72, 0.40], [0.2, 0.25], [1.2, 0.9], [-2.4, 0.1], [3.0, 1.2], [0.0, -0.3]];
let totalMis = 0, totalPx = 0;
for (const [az, el] of angles) {
  const cam = new V.Camera();
  cam.az = az; cam.el = el; cam.zoom = 1;
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const res = V.rasterize(scene, cam, VW, VH, { showFrame: false });
  const P = V.frameParams(scene, cam, VW, VH);
  let mis = 0, graze = 0, cnt = 0;
  for (let py = 0; py < VH; py += 2) {
    for (let xx = 0; xx < VW; xx += 2) {
      const sx = (xx + 0.5 - P.cx) / P.focal;
      const sy = -((py + 0.5) - P.cy) / P.focal;
      let dx = P.b.f.x + P.b.r.x * sx + P.b.u.x * sy;
      let dy = P.b.f.y + P.b.r.y * sx + P.b.u.y * sy;
      let dz = P.b.f.z + P.b.r.z * sx + P.b.u.z * sy;
      const m = Math.hypot(dx, dy, dz);
      dx /= m; dy /= m; dz /= m;
      let bestT = Infinity, bestId = -1;
      for (const b of scene.boxes) {
        const t = hit(P.eye.x, P.eye.y, P.eye.z, dx, dy, dz, b);
        if (t != null && t < bestT - 1e-9) { bestT = t; bestId = b.id; }
      }
      const got = res.ids[py * VW + xx];
      if (got !== bestId) {
        // 擦边像素: 射线正好打在箱体棱边上时, 填充用的多边形内外判定与
        // 射线-AABB 的严格不等号会有 1 像素差 —— 深度几乎相同, 不算错位。
        const dGot = res.depth[py * VW + xx];
        if (isFinite(dGot) && Math.abs(dGot - bestT) < 1.0) graze++;
        else mis++;
      }
      cnt++;
    }
  }
  totalMis += mis; totalPx += cnt;
  ok('视角 az=' + az.toFixed(2) + ' el=' + el.toFixed(2) + ' 遮挡一致', mis === 0,
    '错位=' + mis + '/' + cnt + ' 擦边=' + graze);
}
ok('全部视角遮挡零错位', totalMis === 0, totalMis + '/' + totalPx);

console.log('-- 2) 拾取 --');
{
  const cam = new V.Camera();
  cam.az = -0.72; cam.el = 0.40; cam.zoom = 1;
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const res = V.rasterize(scene, cam, VW, VH, { showFrame: false });
  const P = V.frameParams(scene, cam, VW, VH);
  let checked = 0, bad = 0;
  for (const b of scene.boxes) {
    const wp = { x: b.x + b.l / 2, y: b.y + b.w / 2, z: b.z + b.h };
    const p = V.projectPoint(wp, P);
    if (!p) continue;
    const px = Math.round(p.x), py = Math.round(p.y);
    if (px < 0 || py < 0 || px >= VW || py >= VH) continue;
    if (res.ids[py * VW + px] !== b.id) continue;      // 被挡住的件不算
    checked++;
    // 顶面中心正好落在棱线上时, 射线可能先打到相邻件 —— 再试顶面内缩的 4 个点
    const ix = b.l * 0.3, iy = b.w * 0.3;
    const probes = [[0, 0], [ix, iy], [-ix, iy], [ix, -iy], [-ix, -iy]];
    let hitOne = false;
    for (const [ox, oy] of probes) {
      const q = V.projectPoint({ x: b.x + b.l / 2 + ox, y: b.y + b.w / 2 + oy, z: b.z + b.h }, P);
      if (!q) continue;
      const qx = Math.round(q.x), qy = Math.round(q.y);
      if (qx < 0 || qy < 0 || qx >= VW || qy >= VH) continue;
      if (res.ids[qy * VW + qx] !== b.id) continue;
      if (V.rayPick(scene, cam, VW, VH, qx, qy) === b.id) { hitOne = true; break; }
    }
    if (!hitOne) bad++;
  }
  ok('可见件中心拾取命中自身', bad === 0, 'checked=' + checked + ' bad=' + bad);
  ok('拾取有可测样本', checked > 0, 'checked=' + checked);
}

console.log('-- 3) 投影基本性质 --');
{
  const cam = new V.Camera();
  const P = V.frameParams(scene, cam, VW, VH);
  const c = V.projectPoint({ x: L / 2, y: W / 2, z: H / 2 }, P);
  ok('目标点投影到画面中心', Math.abs(c.x - VW / 2) < 1e-6 && Math.abs(c.y - VH / 2) < 1e-6,
    c.x.toFixed(2) + ',' + c.y.toFixed(2));
  const p2 = V.projectPoint({ x: L, y: W / 2, z: H / 2 }, P);
  ok('沿 x 正方向投影到右侧', p2.x > c.x);
  const p3 = V.projectPoint({ x: L / 2, y: W / 2, z: H }, P);
  ok('沿 z 正方向投影到上方', p3.y < c.y);
}

console.log('-- 4) 序号口径与工程图一致 --');
{
  const plan = [
    { pkg: { uid: 'a', name: '泵', spec: 'P-1', packType: '木箱', gross: 100 }, x: 0, y: 0, z: 0, l: 1000, w: 800, h: 600 },
    { pkg: { uid: 'b', name: '泵', spec: 'P-1', packType: '木箱', gross: 100 }, x: 1000, y: 0, z: 0, l: 1000, w: 800, h: 600 },
    { pkg: { uid: 'c', name: '阀', spec: 'V-2', packType: '铁托', gross: 50 }, x: 0, y: 900, z: 0, l: 500, w: 500, h: 400 }
  ];
  const m = D.kindSeqMap(plan);
  ok('同规格件同号', m.byUid.get('a') === m.byUid.get('b'), 'a=' + m.byUid.get('a') + ' b=' + m.byUid.get('b'));
  ok('不同规格不同号', m.byUid.get('c') !== m.byUid.get('a'), 'c=' + m.byUid.get('c'));
  ok('按首次出现顺序编号', m.byUid.get('a') === 1 && m.byUid.get('c') === 2);
  ok('种类数正确', m.kinds === 2, 'kinds=' + m.kinds);
}

console.log('-- 5) 性能 --');
{
  const big = V.buildScene({
    container: { L: L, W: W, H: H, type: 'container' },
    items: makeItems(200, L, W, H), showFrame: true
  });
  const cam = new V.Camera();
  const t0 = Date.now();
  const r = V.rasterize(big, cam, 900, 460, { showFrame: true });
  const dt = Date.now() - t0;
  ok('200 件一柜光栅 < 1500 ms', dt < 1500, dt + ' ms');
  ok('光栅结果非空', r.color.length === 900 * 460);
}

console.log('-- 6) 放大到极限不空屏 --');
{
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  let worst = 0;
  for (const z of [3, 6, 12]) {
    cam.zoom = z;
    const r = V.rasterize(scene, cam, 320, 200, { showFrame: true });
    let n = 0;
    for (let i = 0; i < r.color.length; i += 4) {
      const bg = (r.color[i] & 255) === 246 && ((r.color[i] >> 8) & 255) === 246;
      if (!bg) n++;
    }
    if (n < 200) worst++;
    ok('zoom=' + z + ' 仍有画面内容', n >= 200, '非背景像素=' + n);
  }
  ok('放大到极限不空屏', worst === 0);
}

console.log('-- 7) 开启载具框架后, 件的可见性不被搞错 --');
{
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const r0 = V.rasterize(scene, cam, 320, 200, { showFrame: false });
  const r1 = V.rasterize(scene, cam, 320, 200, { showFrame: true });
  const nItems = items.length;
  let wrong = 0, covered = 0;
  for (let i = 0; i < r0.ids.length; i++) {
    const a = r0.ids[i];
    if (a < 0 || a >= nItems) continue;          // 只看"没框架时可见的件"
    const b = r1.ids[i];
    if (b === a) continue;
    if (b >= nItems) { covered++; continue; }    // 被框架梁挡住 —— 合理
    wrong++;                                     // 变成了别的件 —— 错位
  }
  ok('框架不遮挡出错的件', wrong === 0, '错位=' + wrong + ' 被梁挡=' + covered);
}

console.log('-- 8) 可见件数量(序号标注的覆盖面) --');
{
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const r = V.rasterize(scene, cam, 640, 400, { showFrame: false });
  const P = V.frameParams(scene, cam, 640, 400);
  let vis = 0;
  for (const b of scene.boxes) {
    const p = V.projectPoint({ x: b.x + b.l / 2, y: b.y + b.w / 2, z: b.z + b.h }, P);
    if (!p) continue;
    const px = Math.round(p.x), py = Math.round(p.y);
    if (px < 0 || py < 0 || px >= 640 || py >= 400) continue;
    if (r.ids[py * 640 + px] === b.id) vis++;
  }
  ok('顶面可见的件有足够数量(可标序号)', vis >= 10, 'visible=' + vis + '/' + items.length);
}

console.log('-- 9) 缩放真实生效(走 _fit 的真实渲染路径) --');
{
  // 回归: 旧版 _fit 每帧用当前 zoom 重新拟合相机距离, 把缩放完全抵消 ——
  // 滚轮与 ＋/－ 看起来毫无反应(实测 zoom=1.12~12 有效距离恒为 14231 mm)。
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const fit = () => V.View3D.prototype._fit.call({ cam: cam }, scene, 900, 430);
  fit();
  const base = V.frameParams(scene, cam, 900, 430).dist;
  let worst = 0;
  for (const z of [1.12, 2, 3, 6, 12]) {
    cam.zoom = z; fit();
    const ratio = base / V.frameParams(scene, cam, 900, 430).dist;
    const good = Math.abs(ratio - z) / z <= 0.02;
    if (!good) worst++;
    ok('zoom=' + z + ' 有效相机距离按比例拉近', good, '基准/实际=' + ratio.toFixed(3));
  }
  ok('缩放不被 _fit 抵消', worst === 0);
  cam.zoom = 1; fit();
  const back = V.frameParams(scene, cam, 900, 430).dist;
  ok('回到 zoom=1 基准距离还原', Math.abs(back - base) / base < 0.02,
     'base=' + base.toFixed(1) + ' now=' + back.toFixed(1));
}

console.log('-- 10) 相机进到件内部时, 拾取与光栅口径一致 --');
{
  const b = scene.boxes.find(x => x.kind === 'item');
  const cam = new V.Camera();
  cam.tx = b.x + b.l / 2; cam.ty = b.y + b.w / 2; cam.tz = b.z + b.h / 2;
  cam.fitDist = 10;                 // 相机贴在件中心
  const P = V.frameParams(scene, cam, 320, 200);
  const inside = P.eye.x > b.x && P.eye.x < b.x + b.l &&
                 P.eye.y > b.y && P.eye.y < b.y + b.w &&
                 P.eye.z > b.z && P.eye.z < b.z + b.h;
  const id = V.rayPick(scene, cam, 320, 200, 160, 100);
  ok('相机确实在该件内部', inside);
  ok('件内部的相机拾取不到该件(它此时不可见)', id !== b.id, 'pick=' + id + ' 该件=' + b.id);
}

console.log('-- 11) 用户录入文本转义 --');
{
  ok('转义 < > & "', V.esc('<b>&"') === '&lt;b&gt;&amp;&quot;', V.esc('<b>&"'));
  ok('空值不报错', V.esc(null) === '' && V.esc(undefined) === '');
}
console.log('-- 12) 相邻箱体的公共棱不被面片盖掉 --');
{
  // 两个并排的箱体: 公共棱必须画出来, 否则两个箱体「连成一片」
  const C2 = { L: 4000, W: 2000, H: 2000, type: 'container' };
  const items2 = [
    { x: 0, y: 0, z: 0, l: 2000, w: 2000, h: 2000, seq: 1, packType: '木箱', name: '甲', spec: '', gross: 100, uid: 'x1' },
    { x: 2000, y: 0, z: 0, l: 2000, w: 2000, h: 2000, seq: 2, packType: '木箱', name: '乙', spec: '', gross: 100, uid: 'x2' }
  ];
  const sc2 = V.buildScene({ container: C2, items: items2, showFrame: false });
  const cam = new V.Camera();
  cam.tx = 2000; cam.ty = 1000; cam.tz = 1000; cam.az = Math.PI / 2; cam.el = 0.02;   // 侧看: 两箱并排
  const W2 = 400, H2 = 300;
  const r = V.rasterize(sc2, cam, W2, H2, { showFrame: false });
  const P = V.frameParams(sc2, cam, W2, H2);
  const p = V.projectPoint({ x: 2000, y: 0, z: 1000 }, P);      // 公共竖棱的中点
  const inView = p && p.x >= 2 && p.x < W2 - 2 && p.y >= 2 && p.y < H2 - 2;
  ok('公共棱投影在画面内', inView, p ? (p.x.toFixed(1) + ',' + p.y.toFixed(1)) : 'null');
  if (inView) {
    const px = Math.round(p.x), py = Math.round(p.y);
    const lum = c => 0.299 * (c & 255) + 0.587 * ((c >> 8) & 255) + 0.114 * ((c >> 16) & 255);
    const le = lum(r.color[py * W2 + px]);
    const ll = lum(r.color[py * W2 + (px - 14)]);
    const lr = lum(r.color[py * W2 + (px + 14)]);
    ok('公共棱处是棱线色(明显深于两侧箱面)', le < ll - 40 && le < lr - 40,
       '棱=' + le.toFixed(0) + ' 左=' + ll.toFixed(0) + ' 右=' + lr.toFixed(0));
  }
}

console.log('-- 13) 旋转时不再忽大忽小(不再莫名缩放) --');
{
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const host = { cam: cam, _fitDirty: true, _fitRef: null };
  V.View3D.prototype._fit.call(host, scene, 900, 430);
  const d0 = V.frameParams(scene, cam, 900, 430).dist;
  let maxD = d0, minD = d0;
  for (const az of [0, 0.4, 0.9, 1.6, 2.4, 3.2, 4.0, 5.0, 6.0]) {
    cam.az = az;
    V.View3D.prototype._fit.call(host, scene, 900, 430);
    const d = V.frameParams(scene, cam, 900, 430).dist;
    if (d > maxD) maxD = d;
    if (d < minD) minD = d;
  }
  ok('只转方位角: 相机距离变化 ≤ 12%(旧版是 68%)', (maxD - minD) / d0 <= 0.12,
     '基准=' + d0.toFixed(1) + ' 区间=' + minD.toFixed(1) + '~' + maxD.toFixed(1));
  ok('旋转时模型不会突然变大(距离不小于基准)', minD >= d0 - 1, 'min=' + minD.toFixed(1));
  cam.az = 0.72;
  V.View3D.prototype._fit.call(host, scene, 900, 430);
  const dBack = V.frameParams(scene, cam, 900, 430).dist;
  ok('转回原方位角距离还原(不会越拉越远)', Math.abs(dBack - d0) / d0 < 0.02, '距离=' + dBack.toFixed(1));
  cam.el = 1.30;
  V.View3D.prototype._fit.call(host, scene, 900, 430);
  const dTop = V.frameParams(scene, cam, 900, 430).dist;
  ok('俯视(仰角大变)会拉远以装下整柜', dTop > d0 * 1.05, '俯视距离=' + dTop.toFixed(1));
  // 预设视角: 精确取景; 一旦开始拖动回到基准比例(模型不会一直缩得很小)
  host._fitPreset = true;
  cam.el = 0.40; cam.az = Math.PI / 2;
  V.View3D.prototype._fit.call(host, scene, 900, 430);
  const dPreset = V.frameParams(scene, cam, 900, 430).dist;
  ok('预设视角按该朝向精确取景', dPreset < d0, '预设距离=' + dPreset.toFixed(1) + ' 基准=' + d0.toFixed(1));
  host._fitPreset = false;
  V.View3D.prototype._fit.call(host, scene, 900, 430);
  const dFree = V.frameParams(scene, cam, 900, 430).dist;
  ok('开始拖动后回到基准比例', Math.abs(dFree - d0) / d0 < 0.02, '自由距离=' + dFree.toFixed(1));
}

console.log('-- 14) 超采样: 降采样平均正确 + 渲染耗时可接受 --');
{
  const col = new Uint32Array(4), dep = new Float32Array(4), ids = new Int32Array(4);
  for (let i = 0; i < 4; i++) { col[i] = V.u32(10 + i * 10, 20, 30); dep[i] = 100 + i; ids[i] = i; }
  const d = V.downsample(col, dep, ids, 1, 1, 2);
  const c = d.color[0];
  ok('降采样取块内平均', (c & 255) === 25 && ((c >> 8) & 255) === 20 && ((c >> 16) & 255) === 30,
     'RGB=' + (c & 255) + ',' + ((c >> 8) & 255) + ',' + ((c >> 16) & 255));
  ok('降采样深度取最近', d.depth[0] === 100, 'depth=' + d.depth[0]);
  ok('降采样 id 取最近面样本(与深度一致)', d.ids[0] === 0, 'id=' + d.ids[0]);
  const sc3 = V.buildScene({ container: { L: L, W: W, H: H, type: 'container' },
                             items: makeItems(200, L, W, H), showFrame: true });
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const t0 = Date.now();
  const r2 = V.rasterize(sc3, cam, 900, 460, { showFrame: true, ssaa: 2 });
  const dt2 = Date.now() - t0;
  const t1 = Date.now();
  V.rasterize(sc3, cam, 900, 460, { showFrame: true, ssaa: 1 });
  const dt1 = Date.now() - t1;
  ok('200 件 2× 超采样渲染 < 900 ms', dt2 < 900, dt2 + ' ms (1× 为 ' + dt1 + ' ms)');
  ok('2× 渲染结果尺寸与画布一致', r2.color.length === 900 * 460);
}
console.log('-- 15) 双指捏合: 锚点世界点始终投影在两指中点 --');
{
  const cam = new V.Camera();
  cam.tx = L / 2; cam.ty = W / 2; cam.tz = H / 2;
  const cssW = 900, cssH = 430;
  // 先做一次取景, 得到真实的 fitDist
  const host = { cam: cam, _fitDirty: true, _fitRef: null };
  V.View3D.prototype._fit.call(host, scene, cssW, cssH);
  const P0 = V.frameParams(scene, cam, cssW, cssH);
  // 取「屏幕中点压住的那个件」: 用射线求交拿世界点
  // 自动找一个能命中货物件的屏幕点(手机上捏合可能落在空处, 那样退化为目标平面锚点)
  let mid0 = null, dep = null;
  for (let gy = 0; gy < cssH && !mid0; gy += 7) {
    for (let gx = 0; gx < cssW; gx += 7) {
      const t = V.rayDepth(scene, cam, cssW, cssH, gx + 0.5, gy + 0.5);
      if (t != null) { mid0 = { x: gx + 0.5, y: gy + 0.5 }; dep = t; break; }
    }
  }
  ok('能找到命中货物件的屏幕点(拿到真实深度)', dep != null, 'depth=' + dep);
  if (dep != null) {
    const sx = (mid0.x - P0.cx) / P0.focal, sy = -((mid0.y) - P0.cy) / P0.focal;
    const d = {
      x: P0.b.f.x + P0.b.r.x * sx + P0.b.u.x * sy,
      y: P0.b.f.y + P0.b.r.y * sx + P0.b.u.y * sy,
      z: P0.b.f.z + P0.b.r.z * sx + P0.b.u.z * sy
    };
    const world = { x: P0.eye.x + d.x * dep, y: P0.eye.y + d.y * dep, z: P0.eye.z + d.z * dep };
    const anchor = V.pinchAnchor(scene, cam, cssW, cssH, mid0.x, mid0.y);
    // 模拟: 两指从 100px 撑到 200px, 中点同时移到别处
    const d0 = 100, d1 = 200;
    const mid1 = { x: mid0.x + 60, y: mid0.y - 40 };
    const sol = V.pinchSolve(anchor, mid1.x, mid1.y, d1, d0);
    ok('捏合放大后 zoom 变大约 2 倍', Math.abs(sol.zoom / anchor.zoom0 - 2) < 0.02,
       'zoom ' + anchor.zoom0.toFixed(3) + ' -> ' + sol.zoom.toFixed(3));
    // 把新相机参数装回去, 验证锚点世界点仍投影在 mid1
    const cam2 = new V.Camera();
    cam2.tx = cam.tx; cam2.ty = cam.ty; cam2.tz = cam.tz;
    cam2.az = cam.az; cam2.el = cam.el;
    cam2.fitDist = cam.fitDist; cam2.zoom = sol.zoom;
    cam2.panX = sol.panX; cam2.panY = sol.panY;
    const P1 = V.frameParams(scene, cam2, cssW, cssH);
    const pr = V.projectPoint(world, P1);
    ok('锚点世界点仍投影在两指中点(误差 < 1.5 px)',
       pr && Math.abs(pr.x - mid1.x) < 1.5 && Math.abs(pr.y - mid1.y) < 1.5,
       '投影 ' + (pr ? pr.x.toFixed(2) + ',' + pr.y.toFixed(2) : 'null') +
       ' 目标 ' + mid1.x.toFixed(2) + ',' + mid1.y.toFixed(2));
    // 缩小方向也要成立
    const sol2 = V.pinchSolve(anchor, mid0.x, mid0.y, 50, 100);
    const cam3 = new V.Camera();
    cam3.tx = cam.tx; cam3.ty = cam.ty; cam3.tz = cam.tz;
    cam3.az = cam.az; cam3.el = cam.el;
    cam3.fitDist = cam.fitDist; cam3.zoom = sol2.zoom;
    cam3.panX = sol2.panX; cam3.panY = sol2.panY;
    const P2 = V.frameParams(scene, cam3, cssW, cssH);
    const pr2 = V.projectPoint(world, P2);
    ok('缩小 0.5 倍后锚点世界点仍投影在原中点',
       pr2 && Math.abs(pr2.x - mid0.x) < 1.5 && Math.abs(pr2.y - mid0.y) < 1.5,
       '投影 ' + (pr2 ? pr2.x.toFixed(2) + ',' + pr2.y.toFixed(2) : 'null'));
    ok('缩放被夹在 0.25~12',
       V.pinchSolve(anchor, mid1.x, mid1.y, 1e6, 100).zoom === 12 &&
       V.pinchSolve(anchor, mid1.x, mid1.y, 0.001, 100).zoom === 0.25);
  }
}

console.log('');
console.log(fails === 0 ? '===== 三维视图自测: 全部通过 =====' : '===== 三维视图自测: 失败 ' + fails + ' 项 =====');
process.exit(fails === 0 ? 0 : 1);
