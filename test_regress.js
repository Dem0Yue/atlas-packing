/* ============================================================================
 * 缺陷回归测试 test_regress.js —— 覆盖本轮深度自检发现并修复的每一个缺陷
 *
 * 修复前的实际表现(均为实测复现, 非推测):
 *   ① 假无解: 面积下界被窄边条件吞掉 + 搜索柜数被钉死在下界+2 ⇒ 可解的货判成无解
 *   ② 侧倒几何错误: 侧倒后高度仍取原高, 原尺寸有一维凭空消失
 *   ③ 比较器口径矛盾: "最大尾留小"与"块内密度高"方向相反 ⇒ 选中更松散的方案
 *   ④ 负毛重被接受: "毛重 ≤ 载重上限"恒成立, 载重上限形同虚设
 *   ⑤ 木箱堆码限高只在叠放路径生效, 平铺绕过 ⇒ 求解器产出自家校验器判 FAIL 的方案
 *   ⑥ 精修阶段无超时: 预算形同虚设, 大批量时界面长时间无响应
 *   ⑦ 载具编号 > 26 退化成符号字符
 *   ⑧ 分段尺寸链的合并段无标签 ⇒ 画出尺寸线却没有数字
 *   ⑨ 横断面①②可能是同一断面的重复图
 *   ⑩ 相邻窄件的 h= 标注重叠
 *   ⑪ 件号被合成重心的不透明白圆整块擦掉
 *   ⑫ 标题栏字段值不截断 ⇒ 长货号压出图框
 *   ⑬ 载重上限为 0 时图面出现 Infinity%
 *   ⑭ 明细表件数过多时越出图框
 *   ⑮ 说明栏放不下时静默丢行, 先吃掉安全声明
 *   ⑯ 窄件件号在三个视图里全部丢失
 * ==========================================================================*/
const S = require('./solver.js');
const D = require('./draw.js');

const C40 = { type: 'container', L: 12032, W: 2352, H: 2698, payload: 26000 };
const C20 = { type: 'container', L: 5898, W: 2352, H: 2393, payload: 28000 };
const FLAT13 = { type: 'flatbed', L: 13000, W: 2500, H: 3000, payload: 30000 };
const CONS = Object.assign({}, S.DEFAULT_CONS, {
  stackableTypes: ['木箱'], stackWeightLimit: 100, woodStackMax: 2500,
  centerBlock: true, centerStack: true, allowRotateY: true, allowTilt: false, maxContainers: 0
});

let bad = 0;
function chk(name, ok, detail) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? '  (' + detail + ')' : ''}`);
  if (!ok) bad++;
}
function section(t) { console.log(`\n[${t}]`); }

const row = (name, l, w, h, gross, pack) => ({
  name, l, w, h, qty: 1, unitGross: gross, unitNet: gross, packType: pack || '木箱',
  mode: 'packed', spec: ''
});

/* ==================== ① 假无解 ==================== */
section('① 假无解: 可解的货不得被判成无解');
{
  // 24 件 2000×2340 装 20GP: 宽度几乎占满, 每柜只能放 1~2 件
  const rows = [];
  for (let i = 0; i < 24; i++) rows.push(row('宽件' + i, 2000, 2340, 1000, 500));
  const pkgs = S.normalizeItems(rows, CONS);
  const lb = S.lowerBound(pkgs, C20, CONS);
  const realAreaLB = Math.ceil(pkgs.reduce((s, p) => s + p.l * p.w, 0) / (C20.L * C20.W));
  chk('面积下界不再被窄边条件吞掉', lb >= realAreaLB, `下界 ${lb} / 应 ≥ ${realAreaLB}`);
  const res = S.solve(rows, C20, CONS, { timeBudgetMs: 8000 });
  chk('默认「柜数上限=0(不限)」下有解', !!res.best, res.best ? res.best.containers.length + ' 柜' : '无解');
  if (res.best) {
    chk('解的校验全通过', res.checks.every(c => c.ok),
      res.checks.filter(c => !c.ok).map(c => c.name).join('; '));
  }
}

/* ==================== ② 侧倒几何 ==================== */
section('② 侧倒: 三维尺寸必须守恒');
{
  const rows = [row('侧倒件', 2000, 1000, 800, 500)];
  const res = S.solve(rows, C40, Object.assign({}, CONS, { allowTilt: true }), { timeBudgetMs: 1500 });
  const p = res.best && res.best.containers[0].placements[0];
  chk('侧倒后体积守恒', !!p && Math.abs(p.l * p.w * p.h - 2000 * 1000 * 800) < 1,
    p ? `落位 ${p.l}×${p.w}×${p.h} = ${(p.l * p.w * p.h / 1e9).toFixed(4)} m³ (原 1.6000 m³)` : '无解');
  chk('侧倒后高度取自原尺寸的某一维', !!p && [2000, 1000, 800].includes(p.h),
    p ? `h=${p.h}` : '无解');
}

/* ==================== ③ 比较器口径 ==================== */
section('③ 方案比较: 密度高的方案必须胜出');
{
  const I = S._internals;
  const mk = xs => {
    const c = I.newContainer(C40);
    c.placements = xs.map((x, i) => ({
      pkg: { uid: i, name: 'p' + i, gross: 1000, packType: '木箱', l: 1000, w: 1000, h: 1000, stackable: true },
      x, y: 0, z: 0, l: 1000, w: 1000, h: 1000, rot: false
    }));
    I.alignBlock(c, CONS); I.balanceLongitudinal(c, CONS);
    c.tag = 'A';
    return c;
  };
  const compact = mk([0, 1000, 2000, 3000, 4000]);    // 块长 5000, 密度高
  const spread = mk([0, 1750, 3500, 5250, 7000]);    // 块长 8000, 密度低
  const solA = { containers: [compact], stacked: 0, packageCount: 5, totalGross: 5000 };
  const solB = { containers: [spread], stacked: 0, packageCount: 5, totalGross: 5000 };
  const cmp = I.cmpSol(solA, solB);
  const mA = S.metrics(compact, CONS), mB = S.metrics(spread, CONS);
  chk('更紧凑(密度更高)的方案比较结果更优', cmp < 0,
    `cmpSol(紧凑, 拉开) = ${cmp.toFixed(1)} (<0 才正确) | 密度 ${(mA.planFill * 100).toFixed(1)}% vs ${(mB.planFill * 100).toFixed(1)}%`);
}

/* ==================== ④ 负毛重 ==================== */
section('④ 毛重必须为正数');
{
  const res = S.solve([row('负重件', 1000, 1000, 1000, -500)], C40, CONS, { timeBudgetMs: 800 });
  chk('负毛重货物被拒绝(不产生方案)', !res.best, res.best ? '仍给出了解' : '已拒绝');
  const res2 = S.solve([row('零重件', 1000, 1000, 1000, 0)], C40, CONS, { timeBudgetMs: 800 });
  chk('零毛重货物被拒绝', !res2.best, res2.best ? '仍给出了解' : '已拒绝');
}

/* ==================== ⑤ 木箱堆码限高口径 ==================== */
section('⑤ 木箱堆码限高: 求解器与校验器同口径');
{
  // 单件落地木箱 2600 mm (高于堆码限高 2500) —— 堆码限高只管叠起来的竖列
  const res = S.solve([row('高木箱', 1000, 1000, 2600, 500)], C40, CONS, { timeBudgetMs: 1000 });
  chk('单件落地木箱按载具内高放行, 不误判堆码超限',
    !!res.best && res.checks.every(c => c.ok),
    res.checks ? res.checks.filter(c => !c.ok).map(c => c.name + ' ' + c.detail).join('; ') || '全部通过' : '无解');
  // 叠起来的竖列必须受堆码限高约束
  const rows = [
    row('底箱', 1200, 1200, 2000, 500),
    row('顶箱', 1000, 1000, 1000, 80)
  ];
  const res2 = S.solve(rows, C40, CONS, { timeBudgetMs: 1500 });
  const m = res2.best && S.metrics(res2.best.containers[0], CONS);
  chk('叠放竖列总高 ≤ 堆码限高', !!m && m.woodMax <= CONS.woodStackMax + 1e-6,
    m ? `堆高 ${m.woodMax} / ${CONS.woodStackMax}` : '无解');
  chk('无叠放时堆码总高记 0', !!m && m.stacked === 0 && m.woodMax === 0,
    m ? `叠放 ${m.stacked} 件, 堆高 ${m.woodMax}` : '无解');
}

/* ==================== ⑥ 时间预算 ==================== */
section('⑥ 求解必须守时');
{
  const rows = [];
  for (let i = 0; i < 120; i++) rows.push(row('件' + i, 800 + (i % 5) * 100, 600 + (i % 3) * 100, 900, 100 + i));
  const t = Date.now();
  const res = S.solve(rows, C40, CONS, { timeBudgetMs: 3000 });
  const dt = Date.now() - t;
  chk('120 件求解在预算内完成', dt <= 5000, `实耗 ${dt} ms (预算 3000 ms)`);
  chk('120 件能求出方案', !!res.best, res.best ? res.best.containers.length + ' 柜' : '无解');
}

/* ==================== ⑦ 载具编号 ==================== */
section('⑦ 载具编号');
{
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(row('件' + i, 2400, 1200, 1500, 500));
  const res = S.solve(rows, C40, Object.assign({}, CONS, { maxContainers: 30 }), { timeBudgetMs: 6000 });
  const tags = res.best ? res.best.containers.map(c => c.tag) : [];
  chk('超过 26 个载具时编号仍为字母', tags.every(t => /^[A-Z]{1,2}$/.test(t)),
    tags.length > 26 ? `共 ${tags.length} 个, 末三个 ${tags.slice(-3).join(',')}` : `共 ${tags.length} 个`);
}

/* ==================== ⑧⑨⑩⑪⑫⑬ 图纸缺陷 ==================== */
section('⑧⑨⑩⑪⑫⑬ 图纸绘制');
{
  const mkPlan = (n, l) => Array.from({ length: n }, (_, i) => ({
    pkg: { uid: i, name: '件' + i, packType: '木箱', gross: 100, cbm: 0.001 },
    x: (i % 6) * 2000, y: Math.floor(i / 6) * 600, z: 0, l: l || 1900, w: 550, h: 500, rot: false
  }));
  const sheet = (plan, C, meta) => D.drawSheet({ container: C || C40, plan, cons: CONS, meta: meta || { tag: 'A', project: 'p', scale: 45 } });

  // ⑧ 合并段空标签
  const narrow = [
    { pkg: { uid: 0, name: '窄件', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 0, z: 0, l: 100, w: 600, h: 300, rot: false },
    { pkg: { uid: 1, name: '大件', packType: '木箱', gross: 900, cbm: 0.01 }, x: 100, y: 0, z: 0, l: 4000, w: 2000, h: 1000, rot: false }
  ];
  const svg8 = sheet(narrow);
  const empty8 = (svg8.match(/<text[^>]*font-size="2\.82"[^>]*><\/text>/g) || []).length;
  chk('分段尺寸链无空标签', empty8 === 0, `空标签 ${empty8} 个`);

  // ⑨ 横断面①②内容不同
  const same = [
    { pkg: { uid: 0, name: 'A', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 0, z: 0, l: 3000, w: 2352, h: 1000, rot: false },
    { pkg: { uid: 1, name: 'B', packType: '木箱', gross: 100, cbm: 0.001 }, x: 3000, y: 0, z: 0, l: 2000, w: 2352, h: 1000, rot: false }
  ];
  const svg9 = sheet(same);
  const t1 = /横断面图 ①[^<]*/.exec(svg9), t2 = /横断面图 ②[^<]*/.exec(svg9);
  chk('两个横断面不是同一位置', !!(t1 && t2) && t1[0].replace(/[^0-9]/g, '') !== t2[0].replace(/[^0-9]/g, ''),
    `① ${t1 && t1[0]} | ② ${t2 && t2[0]}`);

  // ⑩ 相邻窄件 h= 标注重叠
  const narrowPair = [
    { pkg: { uid: 0, name: 'a', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 0, z: 0, l: 1000, w: 250, h: 1200, rot: false },
    { pkg: { uid: 1, name: 'b', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 250, z: 0, l: 1000, w: 250, h: 1200, rot: false }
  ];
  const svg10 = sheet(narrowPair);
  const hs = [...svg10.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="2\.47"[^>]*>(h=\d+)</g)]
    .map(m => ({ x: +m[1], s: m[3] }));
  let minD = Infinity;
  for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) minD = Math.min(minD, Math.abs(hs[i].x - hs[j].x));
  chk('相邻件的 h= 标注不重叠', hs.length < 2 || minD >= 4.6 + 1.6,
    `h 标注 ${hs.length} 个, 最小间距 ${minD === Infinity ? '-' : minD.toFixed(2) + ' mm'} (文字宽约 4.66 + 光晕 1.6)`);

  // ⑪ 件号不被重心白圆擦掉
  const one = [{ pkg: { uid: 0, name: '小件', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 0, z: 0, l: 800, w: 400, h: 300, rot: false }];
  const svg11 = sheet(one);
  const labs11 = [...svg11.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="3\.18"[^>]*>(1)</g)];
  const cogs11 = [...svg11.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="2\.1"[^>]*fill="#fff"/g)];
  let covered = false;
  labs11.forEach(l => cogs11.forEach(c => {
    if (Math.hypot(+l[1] - +c[1], +l[2] - +c[2]) < 2.1 + 1.5) covered = true;
  }));
  chk('件号不被合成重心白圆覆盖', !covered, `件号 ${labs11.length} 个 / 重心 ${cogs11.length} 个`);

  // ⑫ 标题栏长值截断 (只看标题栏字段值: 左对齐, 起点在列内, 右边界不得越过 410)
  const svg12 = sheet(mkPlan(2), C40, { tag: 'A', project: 'p', scale: 45, projectNo: 'DH2026-XZ-0013-A-VERY-LONG-CODE' });
  const vals12 = [...svg12.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*text-anchor="start"[^>]*font-size="2\.65"[^>]*>([^<]*)</g)]
    .map(m => ({ x: +m[1], y: +m[2], s: m[3] }))
    .filter(v => v.y > 230 && v.y < 285);   // 标题栏行(纸面 y 12~58 -> SVG y 239~285)
  const over = vals12.filter(v => v.x + v.s.length * 1.75 > 410);
  chk('标题栏字段值不压出图框', over.length === 0,
    over.length ? over.map(v => v.s).join(',') : `已检 ${vals12.length} 个字段值, 全部在框内`);

  // ⑬ 载重上限为 0
  const svg13 = sheet(mkPlan(2), Object.assign({}, C40, { payload: 0 }));
  chk('载重上限为 0 时图面无 Infinity', (svg13.match(/Infinity/g) || []).length === 0);
}

/* ==================== ⑭ 明细表不越框 ==================== */
section('⑭ 明细表必须完整落在图框内');
{
  const mkPlan = n => Array.from({ length: n }, (_, i) => ({
    pkg: { uid: i, name: '件' + i, packType: '木箱', gross: 100, cbm: 0.001 },
    x: (i % 6) * 2000, y: Math.floor(i / 6) * 600, z: 0, l: 1900, w: 550, h: 500, rot: false
  }));
  for (const n of [14, 28, 30, 40, 60]) {
    const svg = D.drawSheet({ container: C40, plan: mkPlan(n), cons: CONS, meta: { tag: 'A', project: 'p', scale: 45 } });
    // 明细表本体: x 在表格区, 宽度为单块宽; 表底 = 这些矩形的最大 SVG 下沿 -> 换算纸面 y
    const ys = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"([^>]*)\/>/g)]
      .map(m => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4], rest: m[5] }))
      .filter(r => r.x >= 29 && r.x <= 250 && r.w > 50 && r.w < 130)
      .map(r => r.y + r.h);
    const tableBottomPaper = 297 - Math.max.apply(null, ys);
    chk(`N=${n} 件时表格不出图框`, tableBottomPaper >= 10,
      `表底纸面 y=${tableBottomPaper.toFixed(1)} (图框内界 10)`);
  }
}

/* ==================== ⑮ 说明栏不静默丢声明 ==================== */
section('⑮ 说明栏放不下时保留安全声明');
{
  const longName = '超长载具名称'.repeat(6);
  const svg = D.drawSheet({
    container: C40,
    plan: [{ pkg: { uid: 0, name: 'a', packType: '木箱', gross: 100, cbm: 0.001 }, x: 0, y: 0, z: 0, l: 1000, w: 1000, h: 1000, rot: false }],
    cons: CONS, meta: { tag: 'A', project: 'p', scale: 45, vehShort: longName }
  });
  chk('安全声明仍在图面上', svg.indexOf('绑扎强度') >= 0, '说明栏含「不含绑扎强度」');
  chk('省略时给出提示', svg.indexOf('部分说明已略') >= 0 || svg.indexOf('轴荷分配') >= 0);
}

/* ==================== ⑯ 窄件件号不丢 ==================== */
section('⑯ 窄件件号不得丢失');
{
  const mk = l => [{
    pkg: { uid: 0, name: '窄件', packType: '木箱', gross: 100, cbm: 0.001 },
    x: 0, y: 0, z: 0, l, w: 1000, h: 800, rot: false
  }];
  for (const l of [800, 400, 260, 200]) {
    const svg = D.drawSheet({ container: C40, plan: mk(l), cons: CONS, meta: { tag: 'A', project: 'p', scale: 45 } });
    // 件号是唯一加粗的纯数字文本(尺寸数字不加粗)
    const n = (svg.match(/font-weight="bold"[^>]*>1</g) || []).length;
    chk(`件长 ${l} mm 的件在图面上有件号`, n >= 1, `件号「1」出现 ${n} 次`);
  }
}

/* ==================== 17 局部搜索不得空转 ==================== */
section('17 局部搜索(阶段 3)必须真的改进方案');
{
  // 背景: 旧版局部搜索的接受准则要求「总块长/最差柜密度/重心超差/叠放件数」四项全不劣,
  //   而跨柜搬移必然拉长另一柜的块长 —— 实测 264 次尝试 0 次接受, 局部搜索完全空转。
  // 现在改用与 cmpSol 同口径的方案级比较(planCmp), 局部搜索必须真的动手。
  const stress = require('./rows_stress.js');
  const rows = stress.manyMixed;
  const res = S.solve(rows, C40, CONS, { timeBudgetMs: 10000 });
  chk('求解有解', !!res.best, res.best ? res.best.containers.length + ' 柜' : '无解');
  const b = res.best;
  const ms = b.containers.map(c2 => S.metrics(c2, CONS));
  const usedL = ms.reduce((s, m) => s + m.usedL, 0);
  const fillMin = Math.min.apply(null, ms.map(m => m.planFill));
  const cogMax = Math.max.apply(null, ms.map(m => Math.abs(m.cogXOffset)));
  // 基线: 关闭阶段 3 时的实测值(块长 36451 / 密度 0.8501 / 重心 571)
  chk('局部搜索后块长不劣于无局部搜索基线', usedL <= 36451, '实得 ' + usedL + ' mm');
  chk('局部搜索后块内密度不低于无局部搜索基线', fillMin >= 0.8501 - 1e-6,
    '实得 ' + (fillMin * 100).toFixed(2) + '%');
  chk('局部搜索后重心不劣于无局部搜索基线', cogMax <= 571 + 1, '实得 ' + cogMax.toFixed(0) + ' mm');
  chk('局部搜索后校验全通过', (res.checks || []).every(c2 => c2.ok),
    (res.checks || []).filter(c2 => !c2.ok).map(c2 => c2.name).join('; '));
  // 关键: 必须【严格优于】无局部搜索基线, 否则「局部搜索没生效」也会蒙混过关
  chk('局部搜索确实动手了(严格优于基线)', usedL < 36451,
    '块长 ' + usedL + ' mm < 基线 36451 mm');
}

/* ==================== 18 方案级比较口径必须与全局裁决一致 ==================== */
section('18 局部搜索的比较口径必须与 cmpSol 一致');
{
  // planCmp 是 cmpSol 的「一次算完」版本, 两者若有偏差, 局部搜索认定的「更好」
  //   就不是全局意义上的更好 —— 收益会静默消失。这里随机两两比对符号。
  const I = S._internals;
  const stress2 = require('./rows_stress.js');
  const res = S.solve(stress2.manyMixed, C40, CONS, { timeBudgetMs: 6000 });
  const sols = res.all || [];
  let checks = 0, mism = 0;
  if (sols.length >= 2) {
    for (let k = 0; k < 300; k++) {
      const a = sols[(Math.random() * sols.length) | 0];
      const b2 = sols[(Math.random() * sols.length) | 0];
      if (!a || !b2) continue;
      const s1 = Math.sign(I.cmpSol(a, b2));
      const s2 = Math.sign(I.planCmp(I.planStats(a.containers), I.planStats(b2.containers)));
      checks++;
      if (s1 !== s2) mism++;
    }
  }
  chk('比较口径一致性(须有足够方案可比)', checks > 0, '比对 ' + checks + ' 组');
  chk('planCmp 与 cmpSol 的比较结果完全一致', mism === 0, '不一致 ' + mism + ' 组');
}

/* ==================== 19 散货尾箱必须按自己的件数算 ==================== */
section('19 散货尾箱按实际件数算外廓与自重');
{
  // 背景: 旧版把**所有**箱都按满箱外廓算, 尾箱也不例外 ——
  //   450 件 / 每箱 60 → 7 满箱 + 1 尾箱(30 件), 但尾箱占的还是 60 件的箱位与自重。
  //   这既虚增体积也虚增毛重, 现场对不上。
  const rows = [{ name: '散货测试', spec: 'SB-1', packType: '散货', mode: 'loose',
    l: 120, w: 80, h: 10, qty: 450, unitGross: 0.2, unitNet: 0.18, perBox: 60 }];
  const res = S.solve(rows, C40, CONS, { timeBudgetMs: 8000 });
  const boxes = res.packages.filter(p => p.isLoose);
  chk('散货打成 7 满箱 + 1 尾箱', boxes.length === 8, '实得 ' + boxes.length + ' 箱');
  const full = boxes.filter(b2 => b2.pieces === 60);
  const tail = boxes.filter(b2 => b2.pieces === 30);
  chk('满箱 7 个', full.length === 7, '实得 ' + full.length);
  chk('尾箱 1 个且装 30 件', tail.length === 1 && tail[0].pieces === 30,
    '实得 ' + tail.length + ' 个尾箱 / ' + (tail[0] ? tail[0].pieces : '-') + ' 件');
  if (tail.length === 1 && full.length === 7) {
    // 尾箱的体积必须小于满箱(少装一半 → 外廓更小)
    const vFull = full[0].l * full[0].w * full[0].h;
    const vTail = tail[0].l * tail[0].w * tail[0].h;
    chk('尾箱体积小于满箱', vTail < vFull,
      `尾箱 ${tail[0].l}×${tail[0].w}×${tail[0].h} vs 满箱 ${full[0].l}×${full[0].w}×${full[0].h}`);
    // 尾箱自重按自己的体积算 → 尾箱毛重必须小于满箱毛重
    chk('尾箱毛重小于满箱毛重', tail[0].gross < full[0].gross,
      `尾箱 ${tail[0].gross} kg vs 满箱 ${full[0].gross} kg`);
    // 毛重基数必须是单毛重(0.2)而非单净重(0.18):
    //   30 件 × 0.2 = 6 kg + 箱自重; 若用 0.18 则只有 5.4 kg, 每件的包装自重蒸发
    const tare = tail[0].gross - 30 * 0.2;
    chk('毛重基数用单毛重(30 件 × 0.2 = 6 kg + 箱自重)', tare > 0,
      `毛重 ${tail[0].gross} kg, 扣 6 kg 后箱自重 ${tare.toFixed(2)} kg`);
  }
}

/* ==================== 20 件数口径: 原始件数 vs 装载单位数 ==================== */
section('20 原始货品件数与装载单位数必须分开报');
{
  // 散货 450 件打成 8 箱 —— "132 个装载单位" 与 "589 件原始货品" 是两个数,
  //   界面混报会被读成少装了货。
  const demo = require('./rows_demo.js');
  const res = S.solve(demo, C40, CONS, { timeBudgetMs: 10000 });
  const pieces = res.packages.reduce((s, p) => s + (p.pieces || 1), 0);
  const units = res.packages.length;
  chk('每个包装件都带件数标记', res.packages.every(p => p.pieces >= 1),
    '缺标记 ' + res.packages.filter(p => !(p.pieces >= 1)).length + ' 件');
  chk('原始货品件数多于装载单位数(散货被合并成箱)', pieces > units,
    `原始 ${pieces} 件 / 装载单位 ${units} 个`);
  // 原始件数必须等于录入的件数之和
  let entered = 0;
  demo.forEach(r => entered += Math.max(1, Math.round(+r.qty || 0)));
  chk('原始件数与录入件数一致', pieces === entered, `实得 ${pieces} / 录入 ${entered}`);
}

/* ==================== 21 求解器必须如实暴露确定程度 ==================== */
section('21 求解确定程度(下界/已达下界)必须如实暴露');
{
  const demo = require('./rows_demo.js');
  const res = S.solve(demo, C40, CONS, { timeBudgetMs: 10000 });
  chk('暴露载具数下界', typeof res.lowerBound === 'number' && res.lowerBound >= 1,
    '下界 ' + res.lowerBound);
  chk('暴露 foundContainers', res.foundContainers === res.best.containers.length,
    'found ' + res.foundContainers);
  // provedOptimal 只在"找到的柜数 == 下界"时为真 ——
  //   否则界面必须说"本次找到的最少", 不能说"已证最少"
  chk('provedOptimal 仅在达到下界时为真',
    res.provedOptimal === (res.foundContainers === res.lowerBound),
    `found ${res.foundContainers} lb ${res.lowerBound} proved ${res.provedOptimal}`);
  // 演示数据: 体积/重量下界只有 1 柜, 几何碎片化逼到 3 柜 → 不能声称已证最优
  chk('演示案例不得谎称已证最优', res.provedOptimal === false,
    `found ${res.foundContainers} lb ${res.lowerBound}`);
  // 柜数上限收紧时必须真的无解, 且下界与上限都要如实报出来
  const capped = S.solve(demo, C40, Object.assign({}, CONS, { maxContainers: 1 }),
    { timeBudgetMs: 10000 });
  chk('柜数上限 1 时确实无解', !capped.best, 'best ' + (capped.best ? '有' : '无'));
  chk('如实暴露用户设的柜数上限', capped.maxContainers === 1, '上限 ' + capped.maxContainers);
}

console.log(`\n===== 缺陷回归: 失败 ${bad} 项 =====`);
process.exit(bad ? 1 : 0);
