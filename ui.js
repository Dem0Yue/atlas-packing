/* ============================================================================
 * 界面逻辑 ui.js —— 纯前端, 无网络请求, 无 AI 接入
 *  · 本地自动保存/恢复 (localStorage)
 *  · Excel/CSV 粘贴导入 · 逐行输入校验
 *  · 方案计算 · 帕累托备选对比 · 分柜指标卡 · 独立校验清单
 *  · 工程图灯箱查看(缩放/拖动) · SVG/PNG/CSV/TXT/打印导出
 * ==========================================================================*/
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const S = window.装箱Solver, D = window.装箱Draw, V3 = window.装箱View3D;
  let view3d = null;                 // 三维装载视图实例(屏幕查看, 不进打印/PDF)

  // 版本化存储键: 升级后不自动恢复旧版缓存(旧版里可能存有真实客户数据), 从空白开始
  const LS_KEY = 'packing_app_state_v2';

  const state = {
    rows: [],
    result: null,
    picked: 0,
    svgs: [],
    dt: 0,
    vehType: 'container',            // 'container' | 'flatbed'
    lb: { scale: 1, x: 0, y: 0, drag: null }
  };

  /* 演示数据: 合成通用设备清单 (rows_demo.js), 不含任何真实客户/项目信息 */
  const DEMO = (typeof window !== 'undefined' && window.DEMO_ROWS) ? window.DEMO_ROWS.map(d => Object.assign({}, d)) : [];

  /* ------------------------------ 工具 ------------------------------ */
  const escAttr = s => String(s == null ? '' : s).replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const escHtml = s => escAttr(s);
  const PACK_OPTIONS = ['木箱', '铁托', '铁架', '纸箱', '散货', '其他'];
  const MODE_OPTIONS = [['packed', '已包装'], ['loose', '散货']];

  /* ------------------------------ 载具措辞(集装箱 / 平板车) ------------------------------ */
  const VEH = {
    container: {
      type: 'container',
      unit: '个柜', short: '柜', countLabel: '集装箱数',
      box: '柜', head: '柜门端',
      long: '柜内长', wide: '柜内宽', high: '柜内高', top: '柜内最高件',
      occ: '占用柜长', tail: '柜尾预留', gross: '柜毛重',
      util: '柜长利用率', tailSum: '柜尾预留合计',
      idName: '柜号', order: '装柜顺序', tbl: '装柜明细表',
      csvName: '装柜位置表.csv', reportName: '装箱校验报告.txt',
      title: '装箱图', fileTag: '装箱图',
      reportTitle: '集装箱装箱方案 校验报告',
      sub: "40' HIGH CUBE CONTAINER STOWAGE PLAN"
    },
    flatbed: {
      type: 'flatbed',
      unit: '辆车', short: '车', countLabel: '平板车数',
      box: '车厢', head: '车头端',
      long: '车厢长', wide: '车厢宽', high: '货物限高', top: '货物最高件',
      occ: '占用车厢长', tail: '车尾预留', gross: '车货总重',
      util: '车长利用率', tailSum: '车尾预留合计',
      idName: '车号', order: '装车顺序', tbl: '装车明细表',
      csvName: '装车位置表.csv', reportName: '装车校验报告.txt',
      title: '装车图', fileTag: '装车图',
      reportTitle: '平板车装载方案 校验报告',
      sub: 'FLATBED TRUCK LOADING PLAN'
    }
  };
  const vehOf = t => VEH[t === 'flatbed' ? 'flatbed' : 'container'];

  /* 规格简称(图纸标题栏) 与 英文副题 */
  const VEH_SHORT = {
    '40HQ高柜': '40HQ', '40GP标准': '40GP', '20GP标准': '20GP', '45HQ超高柜': '45HQ',
    '13米平板': '13米平板车', '17.5米平板': '17.5米平板车'
  };
  const VEH_SUB = {
    '40HQ高柜': "40' HIGH CUBE CONTAINER STOWAGE PLAN",
    '40GP标准': "40' GENERAL PURPOSE CONTAINER STOWAGE PLAN",
    '20GP标准': "20' GENERAL PURPOSE CONTAINER STOWAGE PLAN",
    '45HQ超高柜': "45' HIGH CUBE CONTAINER STOWAGE PLAN",
    '13米平板': '13 m FLATBED TRUCK LOADING PLAN',
    '17.5米平板': '17.5 m FLATBED TRUCK LOADING PLAN'
  };

  function blankRow() {
    return { name: '', spec: '', packType: '木箱', mode: 'packed',
             l: '', w: '', h: '', qty: 1, unitGross: '', unitNet: '', perBox: '' };
  }
  function todayStr() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }  function toast(msg, type) {
    const box = $('msg');
    const cur = box.querySelector('.msg');
    if (cur) cur.remove();
    const d = document.createElement('div');
    d.className = 'msg ' + (type || 'info');
    d.innerHTML = msg;
    box.insertBefore(d, box.firstChild);
    if (type !== 'bad') setTimeout(() => { if (d.parentNode) d.remove(); }, 6000);
  }

  /* ------------------------------ 参数存取 ------------------------------ */
  const PARAM_IDS = ['proj', 'projNo', 'date', 'scale', 'cPreset', 'cPayload', 'cL', 'cW', 'cH',
    'cMax', 'kStackW', 'kWoodH', 'kCogBand', 'kCenterStack', 'kRotate', 'kTilt'];
  function collectParams() {
    const p = {};
    PARAM_IDS.forEach(id => {
      const el = $(id);
      if (!el) return;
      p[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
    p.obj = getObjective();
    p.stackTypes = Array.from(document.querySelectorAll('#stackTypes input:checked')).map(i => i.value);
    p.vehType = state.vehType;
    return p;
  }
  function applyParams(p) {
    if (!p) return;
    PARAM_IDS.forEach(id => {
      const el = $(id);
      if (!el || p[id] == null) return;
      if (el.type === 'checkbox') el.checked = !!p[id];
      else el.value = p[id];
    });
    if (p.vehType) state.vehType = p.vehType;
    else if (S.FLATBED_PRESETS[p.cPreset]) state.vehType = 'flatbed';
    syncVehLabels();
    if (p.obj) {
      const r = document.querySelector(`input[name=obj][value="${p.obj}"]`);
      if (r) r.checked = true;
    }
    if (p.stackTypes) {
      document.querySelectorAll('#stackTypes input').forEach(i => { i.checked = p.stackTypes.indexOf(i.value) >= 0; });
    }
  }

  /* ------------------------------ 本地自动保存 ------------------------------ */
  let saveTimer = null;
  function saveState() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        rows: state.rows, params: collectParams(), ts: Date.now()
      }));
      // 静默保存: 平时不占视线, 只在"清除缓存"等需要告知时才显示
    } catch (e) { /* 隐私模式等场景忽略 */ }
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 400);
  }
  function loadState() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { return null; }
  }
  function clearSaved() {
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    const s = $('saveHint'); if (s) s.textContent = '本地缓存已清除';
  }

  /* ------------------------------ 逐行校验 ------------------------------ */
  function validateRow(r, C) {
    const w = [];
    const l = +r.l, ww = +r.w, h = +r.h;
    if (!r.name && !r.l) return w;                       // 空行不提示
    if (!(l > 0 && ww > 0 && h > 0)) w.push('尺寸缺失');
    else {
      if (l > C.L || ww > C.W || h > C.H) w.push(C.type === 'flatbed' ? '尺寸超车厢' : '尺寸超柜');
      if (r.mode !== 'loose' && l * ww * h / 1e9 > 60) w.push('单件体积偏大');
    }
    if (!(+r.qty >= 1)) w.push('件数无效');
    if (r.unitGross === '' || r.unitGross == null) w.push('缺毛重');
    else if (+r.unitGross > C.payload) w.push('单件超载重');
    if (r.mode === 'loose' && (r.perBox === '' || r.perBox == null)) w.push('散货未填每箱件');
    return w;
  }

  /* ------------------------------ 表格 ------------------------------ */
  function renderRows() {
    const tb = $('rows');
    const C = getContainer();
    tb.innerHTML = '';
    let errCount = 0, firstErr = -1;
    state.rows.forEach((r, i) => {
      const tr = document.createElement('tr');
      const warn = validateRow(r, C);
      if (warn.length) {
        tr.classList.add('rwarn');
        errCount++;
        if (firstErr < 0) firstErr = i;
        tr.id = 'rowerr' + i;
      }
      tr.innerHTML =
        `<td><input type="text" data-k="name" value="${escAttr(r.name)}" placeholder="例：xx 设备名" title="${escAttr(r.name)}"></td>` +
        `<td><input type="text" data-k="spec" value="${escAttr(r.spec)}" placeholder="例：xx-xx"></td>` +
        `<td><select data-k="packType">${PACK_OPTIONS.map(o =>
            `<option${o === r.packType ? ' selected' : ''}>${o}</option>`).join('')}</select></td>` +
        `<td><select data-k="mode">${MODE_OPTIONS.map(([v, t]) =>
            `<option value="${v}"${r.mode === v ? ' selected' : ''}>${t}</option>`).join('')}</select></td>` +
        `<td><input type="number" data-k="l" value="${r.l}" min="1" placeholder="例：1200"></td>` +
        `<td><input type="number" data-k="w" value="${r.w}" min="1" placeholder="例：800"></td>` +
        `<td><input type="number" data-k="h" value="${r.h}" min="1" placeholder="例：1000"></td>` +
        `<td><input type="number" data-k="qty" value="${r.qty}" min="1" placeholder="例：1"></td>` +
        `<td><input type="number" data-k="unitGross" value="${r.unitGross}" min="0" placeholder="例：500"></td>` +
        `<td><input type="number" data-k="unitNet" value="${r.unitNet}" min="0" placeholder="例：450"></td>` +
        `<td><input type="number" data-k="perBox" value="${r.perBox}" min="1" placeholder="例：5"></td>` +
        `<td class="warncell">${warn.length ? '⚠ ' + escHtml(warn.join('、')) : ''}</td>` +
        `<td class="rowdel" title="删除该行">×</td>`;
      tr.querySelectorAll('[data-k]').forEach(el => {
        const upd = () => {
          const k = el.dataset.k;
          state.rows[i][k] = (el.type === 'number') ? (el.value === '' ? '' : +el.value) : el.value;
          scheduleSave();
        };
        el.addEventListener('input', upd);
        el.addEventListener('change', upd);
      });
      tr.querySelector('.rowdel').addEventListener('click', () => {
        state.rows.splice(i, 1); renderRows(); scheduleSave();
      });
      tb.appendChild(tr);
    });
    // 状态条: 行数 / 错误行数 / 跳到首错 —— 宽屏看不到右侧列, 出错行必须能一键跳过去
    const stat = $('tblStat');
    if (stat) {
      const filled = state.rows.filter(r => r.name || r.l).length;
      stat.innerHTML = `共 <b>${filled}</b> 行` +
        (errCount ? ` · <span class="badcount">${errCount} 行需处理</span>` : ' · 无异常');
    }
    const be = $('btnFirstErr');
    if (be) {
      be.hidden = errCount === 0;
      be.onclick = () => {
        const t = document.getElementById('rowerr' + firstErr);
        if (!t) return;
        t.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const inp = t.querySelector('input');
        if (inp) setTimeout(() => inp.focus(), 260);
      };
    }
  }

  /* ------------------------------ 粘贴导入 ------------------------------ */
  const COL_KEYS = ['name', 'spec', 'packType', 'mode', 'l', 'w', 'h', 'qty', 'unitGross', 'unitNet', 'perBox'];
  /* 表头别名: 命中 3 个以上即认定首行是表头, 按表头名取列(列序可任意);
     否则退回默认列序(品名/规格/包装/模式/长/宽/高/件数/单毛重/单净重/每箱件)。
     别名表覆盖常见叫法, 故**不要求与任何固定模板一致** —— 只要列名能对上,
     或者干脆没有表头按固定列序排, 都能导进来。 */
  const HEADER_ALIAS = {
    '品名': 'name', '名称': 'name', '物料': 'name', '物料名称': 'name', '货名': 'name',
    '设备名称': 'name', '货物名称': 'name', '品名规格': 'name',
    '规格': 'spec', '规格型号': 'spec', '型号': 'spec', '规格/型号': 'spec',
    '包装': 'packType', '包装方式': 'packType', '包装型式': 'packType', '包装类型': 'packType',
    '模式': 'mode', '装载模式': 'mode', '装载方式': 'mode',
    '长': 'l', '长度': 'l', '长mm': 'l', '长(mm)': 'l', '长mm长': 'l',
    '宽': 'w', '宽度': 'w', '宽mm': 'w', '宽(mm)': 'w',
    '高': 'h', '高度': 'h', '高mm': 'h', '高(mm)': 'h',
    '件数': 'qty', '数量': 'qty', '箱数': 'qty', '数量件': 'qty', '件': 'qty',
    '单毛重': 'unitGross', '毛重': 'unitGross', '单件毛重': 'unitGross', '单件重量': 'unitGross',
    '单净重': 'unitNet', '净重': 'unitNet', '单件净重': 'unitNet',
    '每箱件': 'perBox', '每箱数量': 'perBox', '每箱装': 'perBox', '每箱件数': 'perBox'
  };
  // 分隔符: Excel 复制区域是制表符; CSV 是逗号。两者都支持。
  // 判定规则: **只要有制表符就按制表符切** —— 否则品名里带逗号(如「阀门, 40A」)
  // 的 CSV 行会被切碎; 纯 CSV(全无制表符)才按逗号切。
  function parseTsv(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim() !== '');
    if (!lines.length) return [];
    const hasTab = lines.some(l => l.indexOf('\t') >= 0);
    const sep = hasTab ? '\t' : ',';
    return lines.map(l => l.split(sep));
  }
  /** 探测首行是否为表头, 是则返回 {列名→列号} 映射 */
  function headerMap(cells) {
    const map = {}; let hits = 0;
    (cells || []).forEach((c, i) => {
      const t = String(c == null ? '' : c).trim().replace(/\s+/g, '').toLowerCase();
      const k = HEADER_ALIAS[t];
      if (k && map[k] === undefined) { map[k] = i; hits++; }
    });
    return hits >= 3 ? map : null;
  }
  /** 导入结果 + 用了哪种识别方式(供提示条如实告知用户) */
  function rowsFromGrid(grid) {
    const out = [];
    if (!grid.length) return { rows: out, byHeader: false, cols: 0 };
    const hmap = headerMap(grid[0]);
    const start = hmap ? 1 : 0;
    // 识别到的列映射(字段 → 列号)与原始网格一并带回, 供导入预览显示
    const map = {};
    if (hmap) {
      COL_KEYS.forEach((k, i) => { if (hmap[k] !== undefined) map[k] = hmap[k]; });
    }
    for (let ri = start; ri < grid.length; ri++) {
      const cells = grid[ri];
      const r = blankRow();
      COL_KEYS.forEach((k, i) => {
        const idx = hmap ? (hmap[k] !== undefined ? hmap[k] : -1) : i;
        if (idx < 0) return;
        let v = (cells[idx] == null ? '' : String(cells[idx])).trim();
        if (!v) return;
        if (k === 'packType') {
          const hit = PACK_OPTIONS.find(o => o === v) ||
            (v.indexOf('木') >= 0 ? '木箱' : v.indexOf('托') >= 0 ? '铁托' :
             v.indexOf('架') >= 0 ? '铁架' : v.indexOf('纸') >= 0 ? '纸箱' :
             v.indexOf('散') >= 0 ? '散货' : '其他');
          r.packType = hit;
        } else if (k === 'mode') {
          r.mode = (v.indexOf('散') >= 0 || v === 'loose') ? 'loose' : 'packed';
        } else if (['l', 'w', 'h', 'qty', 'unitGross', 'unitNet', 'perBox'].indexOf(k) >= 0) {
          const n = parseFloat(v.replace(/[^\d.\-]/g, ''));
          r[k] = isNaN(n) ? '' : n;
        } else r[k] = v;
      });
      out.push(r);
    }
    return { rows: out, byHeader: !!hmap, cols: hmap ? Object.keys(hmap).length : COL_KEYS.length,
             map: map, grid: grid };
  }
  function handlePaste(e) {
    const cd = e.clipboardData || window.clipboardData;
    if (!cd) return;
    const text = cd.getData('text/plain');
    if (!text || (text.indexOf('\t') < 0 && text.indexOf(',') < 0)) return;   // 非表格数据, 交给浏览器默认处理
    e.preventDefault();
    const grid = parseTsv(text);
    const res = rowsFromGrid(grid);
    if (!res.rows.length) { toast('剪贴板里没有可识别的表格数据', 'bad'); return; }
    applyImport(res);
  }

  /* 导入预览: 列映射 + 前几行, 确认后才写入表格。
     为什么必须预览: 表头识别失败时会退回固定列序, 而固定列序下
     「宽/高」或「单毛重/单净重」调换后仍然全是合法数字 ——
     不看映射直接导入, 错位要到出图时才发现。 */
  function applyImport(res) {
    const grid = res.grid || [];
    const hdr = grid[0] || [];
    const COL_CN = { name: '品名', spec: '规格', packType: '包装', mode: '模式', l: '长',
      w: '宽', h: '高', qty: '件数', unitGross: '单毛重', unitNet: '单净重', perBox: '每箱件' };
    // 映射表: 字段 ← 第几列
    const map = res.byHeader ? res.map : null;
    let rowsHtml = '';
    for (let i = 0; i < Math.min(4, res.rows.length); i++) {
      const r = res.rows[i];
      rowsHtml += `<tr>` + COL_KEYS.map(k => {
        let v = r[k];
        if (k === 'packType' || k === 'mode') v = v || '';
        else if (v === '' || v == null) v = '';
        else v = String(v);
        return `<td>${escHtml(v)}</td>`;
      }).join('') + `</tr>`;
    }
    const mapHtml = res.byHeader
      ? Object.keys(map).map(k => `<span class="mapitem"><b>${COL_CN[k] || k}</b>←第 ${map[k] + 1} 列` +
          `（${escHtml(String(hdr[map[k]] == null ? '' : hdr[map[k]]))}）</span>`).join('')
      : '<span class="mapitem warnmap"><b>未识别到表头</b>：按固定列序 品名/规格/包装/模式/长/宽/高/件数/单毛重/单净重/每箱件 读取。' +
        '请核对下方预览的「长/宽/高」与「单毛重/单净重」是否对位。</span>';
    const warnRows = res.rows.filter(r => {
      const w = validateRow(r, getContainer());
      return w.length;
    }).length;
    const box = $('importPreview');
    box.innerHTML =
      `<div class="ip-head"><b>导入预览</b> —— 识别到 ${res.rows.length} 行` +
      (res.byHeader ? `（按表头识别 ${res.cols} 列）` : '（未识别到表头）') +
      (warnRows ? ` · <span class="badcount">${warnRows} 行需处理</span>` : '') + `</div>` +
      `<div class="ip-map">${mapHtml}</div>` +
      `<div class="ip-scroll"><table class="ip-tab"><thead><tr>` +
      COL_KEYS.map(k => `<th>${COL_CN[k]}</th>`).join('') + `</tr></thead><tbody>` +
      rowsHtml + `</tbody></table></div>` +
      `<div class="ip-foot"><label class="chk"><input type="checkbox" id="ipAppend" checked> 追加到现有明细</label>` +
      `<button class="btn" id="ipCancel" type="button">取消</button>` +
      `<button class="btn primary" id="ipOk" type="button">确认导入</button></div>`;
    box.hidden = false;
    $('ipCancel').onclick = () => { box.hidden = true; box.innerHTML = ''; };
    $('ipOk').onclick = () => {
      const append = $('ipAppend').checked;
      const base = append ? state.rows.filter(r => r.name || r.l) : [];
      state.rows = base.concat(res.rows);
      box.hidden = true; box.innerHTML = '';
      renderRows(); scheduleSave();
      toast(`已导入 <b>${res.rows.length}</b> 行` + (append ? '（追加）' : '（覆盖）'), 'ok');
    };
  }

  /* ------------------------------ 载具预设(集装箱 / 平板车) ------------------------------ */
  function applyPreset() {
    const p = $('cPreset').value;
    const c = S.CONTAINER_PRESETS[p] || S.FLATBED_PRESETS[p];
    if (c) {
      $('cL').value = c.L; $('cW').value = c.W; $('cH').value = c.H; $('cPayload').value = c.payload;
      state.vehType = S.FLATBED_PRESETS[p] ? 'flatbed' : 'container';
    }
    syncVehLabels();
  }
  /** 载具类型决定界面与图纸措辞: 集装箱 / 平板车 */
  function syncVehLabels() {
    const V = vehOf(state.vehType);
    const set = (id, s) => { const e = $(id); if (e) e.textContent = s; };
    set('labL', V.long + ' (mm)');
    set('labW', V.wide + ' (mm)');
    set('labH', V.high + ' (mm)');
    set('labMax', (state.vehType === 'flatbed' ? '车数上限' : '柜数上限') + ' (0=不限)');
  }
  function getContainer() {
    const p = $('cPreset').value;
    const type = state.vehType || (S.FLATBED_PRESETS[p] ? 'flatbed' : 'container');
    const V = vehOf(type);
    let name, short;
    if (p === 'custom') {
      name = (type === 'flatbed' ? '自定义平板车' : '自定义集装箱');
      short = name;
    } else {
      const opt = $('cPreset').options[$('cPreset').selectedIndex];
      name = opt ? opt.text : '40HQ';
      short = VEH_SHORT[p] || '40HQ';
    }
    return {
      type, L: +$('cL').value || 12032, W: +$('cW').value || 2352, H: +$('cH').value || 2698,
      payload: +$('cPayload').value || 26000,
      name, short, sub: VEH_SUB[p] || V.sub, V
    };
  }
  function getCons() {
    const types = [];
    document.querySelectorAll('#stackTypes input:checked').forEach(i => types.push(i.value));
    const cogBandRaw = $('kCogBand') ? +$('kCogBand').value : 10;
    // 0 语义必须逐字段判: 木箱堆码限高 0 = 不限(solver woodHeightOk 的口径),
    // 叠放重量上限 0 = 完全禁止叠放 —— 两个相邻字段含义相反, 不能都用 || 兜底,
    // 否则用户填 0 会被吞成默认 2500, 永远表达不了"不限"。
    const woodRaw = $('kWoodH').value;
    const woodMax = (woodRaw === '' || woodRaw == null) ? 2500 : Math.max(0, +woodRaw || 0);
    const stackRaw = $('kStackW').value;
    const stackLimit = (stackRaw === '' || stackRaw == null) ? 0 : Math.max(0, +stackRaw || 0);
    return {
      stackableTypes: types,
      stackWeightLimit: stackLimit,
      woodStackMax: woodMax,
      cogBand: (isFinite(cogBandRaw) && cogBandRaw >= 0 ? cogBandRaw : 10) / 100,   // 百分比 → 比例
      centerBlock: $('kCenterBlock').checked,
      centerStack: $('kCenterStack').checked,
      allowRotateY: $('kRotate').checked,
      allowTilt: $('kTilt').checked,
      maxContainers: +$('cMax').value || 0,
      boxTareDensity: 120
    };
  }
  function getObjective() {
    const r = document.querySelector('input[name=obj]:checked');
    return r ? r.value : 'cnt';
  }
  /** 按目标挑方案: cnt=柜数优先, flat=平铺优先 */
  function pickByObjective(sols, obj) {
    if (!sols.length) return 0;
    let bi = 0;
    if (obj === 'flat') {
      sols.forEach((s, i) => {
        if (s.stacked < sols[bi].stacked) bi = i;
        else if (s.stacked === sols[bi].stacked && s.containers.length < sols[bi].containers.length) bi = i;
      });
    } else {
      sols.forEach((s, i) => {
        if (s.containers.length < sols[bi].containers.length) bi = i;
        else if (s.containers.length === sols[bi].containers.length && s.stacked < sols[bi].stacked) bi = i;
      });
    }
    return bi;
  }

  /* ------------------------------ 求解 ------------------------------ */
  function solve() {
    const rows = state.rows.filter(r => r.name || r.l);
    if (!rows.length) { toast('请先录入货物明细，或点工具栏「载入演示数据」看效果。', 'bad'); return; }
    if (!$('date').value) $('date').value = todayStr();
    const C = getContainer(), cons = getCons();
    const bad = [];
    rows.forEach(r => { const w = validateRow(r, C); if (w.length) bad.push((r.name || '未命名') + '：' + w.join('、')); });
    if (bad.length) toast('以下行存在问题，请先修正：<br>' + bad.map(escHtml).join('<br>'), 'bad');

    const btn = $('btnSolve');
    btn.disabled = true;
    $('btnSolve2').disabled = true;
    $('engineBadge').hidden = false;
    $('engineBadge').textContent = '计算中…';
    toast('<span class="spin"></span> 正在计算装箱方案…', 'info');
    // 用 setTimeout 让浏览器先绘制"计算中"提示, 再执行同步求解
    setTimeout(() => {
      try {
        const t0 = performance.now();
        // 求解时限按货物件数自动给, 不暴露给操作者
        // 落位策略变多后单件耗时上升, 故按件数放宽(最多 10 s), 避免大清单被截断成"无解"
        const pkgCount = rows.reduce((s, r) => s + Math.max(1, Math.round(+r.qty || 0)), 0);
        const budget = Math.min(10000, Math.max(2000, 1500 + pkgCount * 200));
        const res = S.solve(rows, C, cons, { timeBudgetMs: budget });
        state.result = res;
        state.picked = pickByObjective(res.solutions, getObjective());
        state.svgs = [];
        state.dt = performance.now() - t0;
        renderResult(C, cons, res);
        // 窄屏: 结果在参数区下方很远, 算完主动滚过去 (宽屏布局并列, 不滚)
        if (window.__atlasScrollToResult) setTimeout(window.__atlasScrollToResult, 120);
      } catch (e) {
        toast('计算失败：' + escHtml(e.message || e), 'bad');
        $('cards').innerHTML = ''; $('sheets').innerHTML = '';
        $('altBox').innerHTML = ''; $('checkBox').innerHTML = ''; $('exportBar').style.display = 'none';
        if (view3d) { view3d.setData([], null); $('v3d').style.display = 'none'; }
      } finally {
        btn.disabled = false;
        $('btnSolve2').disabled = false;
        $('engineBadge').hidden = true;      // 算完了就不再占位置
        $('engineBadge').textContent = '';
      }
    }, 30);
  }

  /* ------------------------------ 结果渲染 ------------------------------ */
  /** 单张 A3 上允许的件数上限: 超过就拆成分区放大图 (GB/T 14689 分区惯例)
   *  图上每个件框都要一个圈号, 故真正上限是「件数」而不是「序号种类数」。
   *  (draw.js 内部另有 PIECES_PER_SHEET_MAX, 两者同为 60) */
  const MAX_SEQ_PER_SHEET = 60;

  function planOf(c) {
    return c.placements.map(p => ({
      pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
             gross: p.pkg.gross, cbm: p.pkg.l * p.pkg.w * p.pkg.h / 1e9 },
      x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
    }));
  }
  /** 图纸元信息: 载具类型决定标题栏与页眉措辞; idx/total 出页码 */
  function sheetMeta(C, tag, idx, total) {
    const V = vehOf(C.type);
    return {
      project: $('proj').value, projectNo: $('projNo').value, date: $('date').value,
      tag, drawingNo: 'LD-' + tag + '-01', scale: +$('scale').value,
      preparedBy: $('preparedBy') ? $('preparedBy').value : '',
      checkedBy: $('checkedBy') ? $('checkedBy').value : '',
      containerName: C.name,
      vehType: C.type,
      vehShort: C.short,
      vehTitle: (C.short || '载具') + ' ' + V.title,
      vehSub: C.sub,
      sheetIndex: idx || 1, sheetTotal: total || 1
    };
  }
  /**
   * 无解原因分流 —— 分三档, 措辞严格对应"我们到底知道什么":
   *   ① 硬约束冲突: 已证实的矛盾(单件超内空、毛重非法、总量超上限)。
   *      这些是**确定装不下**, 可以说"无解"。
   *   ② 搜索未找到: 求解器在时限内没找到可行排布。
   *      这**不等于无解** —— 只说明启发式在给定时间内没搜到。
   *      旧版一律说"无解", 会被用户误当成数学结论。
   *   ③ 达到时限被截断: 连可行性都没确认。
   * 旧版一律说"放宽叠放规则/换更大载具", 但零毛重、尺寸超柜这类
   * 输入问题走的是同一句, 用户完全不知道该改哪 —— 这里按实际原因分类。
   */
  function diagnoseNoSolution(rows, C, cons, res) {
    const reasons = [];
    const bad = [];
    rows.forEach((r, i) => {
      const l = +r.l, w = +r.w, h = +r.h, g = +r.unitGross;
      const nm = r.name || '未命名';
      if (!(l > 0 && w > 0 && h > 0)) bad.push(`第 ${i + 1} 行「${nm}」尺寸缺失`);
      else if (l > C.L || w > C.W || h > C.H) bad.push(`第 ${i + 1} 行「${nm}」尺寸超过${C.type === 'flatbed' ? '车厢' : '柜'}内空`);
      if (!(g > 0)) bad.push(`第 ${i + 1} 行「${nm}」毛重非正数`);
      else if (g > C.payload) bad.push(`第 ${i + 1} 行「${nm}」单件毛重超过载重上限`);
    });
    if (bad.length) reasons.push({ kind: 'hard', why: '录入数据与载具规格硬冲突（已证实的矛盾）',
      fix: bad.slice(0, 6).join('；') });
    // 体积/重量下界: 需要比当前允许更多的载具
    const pkg = (res && res.packages) || [];
    if (pkg.length) {
      const vol = pkg.reduce((s, p) => s + p.l * p.w * p.h / 1e9, 0);
      const capV = C.L * C.W * C.H / 1e9;
      const needV = Math.ceil(vol / capV);
      const grossSum = pkg.reduce((s, p) => s + p.gross, 0);
      const needW = Math.ceil(grossSum / C.payload);
      const need = Math.max(needV, needW);
      const maxC = cons.maxContainers > 0 ? cons.maxContainers : Infinity;
      if (need > maxC) {
        reasons.push({ kind: 'hard', why: '货物总量超出允许的载具数量（已证实的矛盾）',
          fix: `按体积/重量至少需 ${need} 个载具，当前上限 ${maxC === Infinity ? '不限' : maxC}` });
      }
      // 单件就超过内空的
      const over = pkg.filter(p => p.l > C.L || p.w > C.W || p.h > C.H);
      if (over.length) reasons.push({ kind: 'hard', why: '有单件超过载具内空（已证实的矛盾）',
        fix: `${over.length} 件的外廓大于 ${C.name} 内空 ${C.L}×${C.W}×${C.H} mm` });
    }
    // ② / ③: 不是硬矛盾, 只是没搜到 —— 措辞必须区分"无解"与"没找到"
    if (!reasons.length) {
      const lb = res && res.lowerBound ? res.lowerBound : 0;
      const maxC = res && res.maxContainers ? res.maxContainers : 0;
      if (maxC > 0) {
        // 用户设了上限: 上限本身可能就是装不下的原因
        reasons.push({ kind: 'search', why: `在${V.countLabel.replace('数', '')}上限 ${maxC} 内未找到可行方案`,
          fix: `体积/重量下界为 ${lb}，但几何排布需要更多${V.short}才能装下。` +
               `可把上限调大（或设为 0 不限）再算一次。` });
      } else {
        reasons.push({ kind: 'search', why: '本次搜索未找到可行方案（不等于无解）',
          fix: `求解器是启发式，${lb > 0 ? `体积/重量下界 ${lb}` : '未算出下界'}；` +
               `在当前时限与约束下没搜到装得下的排布。` +
               `可尝试：放宽叠放规则、提高叠放重量上限、减小包装尺寸，或换更大规格的载具。` });
      }
    }
    return reasons;
  }
  function renderResult(C, cons, res) {
    const V = vehOf(C.type);
    if (!res.best) {
      const rs = diagnoseNoSolution(state.rows, C, cons, res);
      // 只有"已证实的硬矛盾"才叫无解; 没搜到的只能说"未找到方案" ——
      // 求解器是启发式, 把"没搜到"说成"无解"会被当成数学结论。
      const hard = rs.some(r => r.kind === 'hard');
      const head = hard ? '在当前约束下<b>无解</b>。' : '本次<b>未找到可行方案</b>（不等于无解）。';
      toast(head + '<br>' + rs.map(r =>
        `· <b>${escHtml(r.why)}</b>：${escHtml(r.fix)}`).join('<br>'), 'bad');
      $('cards').innerHTML = ''; $('sheets').innerHTML = ''; $('altBox').innerHTML = '';
      $('checkBox').innerHTML = ''; $('exportBar').style.display = 'none';
      if (view3d) { view3d.setData([], null); $('v3d').style.display = 'none'; }
      return;
    }
    const sol = res.solutions[state.picked] || res.best;
    const g = sol.containers.reduce((s, c) => s + S.metrics(c, cons).gross, 0);
    const v = sol.containers.reduce((s, c) => s + S.metrics(c, cons).vol, 0);
    const stackN = sol.stacked;
    const usedRatio = sol.containers.reduce((s, c) => s + S.metrics(c, cons).usedL, 0) /
                     (sol.containers.length * C.L);
    const volRatio = v / ((sol.containers.length * C.L * C.W * C.H) / 1e9);   // v 为 m³

    // 成功提示不再重复摘要卡片上的数字 —— 数字看卡片即可, 横幅只说一句
    // 窄屏额外给一条「回到参数」的路: 结果区在参数区下方几千像素处, 没有返回路就回不去
    $('msg').innerHTML = `<div class="msg ok">✓ 已生成方案</div>` +
      `<div class="backtop noprint"><button class="btn" id="btnBackTop" type="button">↑ 回到参数区</button></div>`;
    const bt = $('btnBackTop');
    if (bt) bt.addEventListener('click', () => {
      const s = document.querySelector('.side');
      if (s && s.scrollIntoView) s.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 被丢弃的录入行: 必须在结果区显式列出 —— 少了货却全绿是最贵的错
    const rej = res.rejected || [];
    if (rej.length) {
      $('msg').innerHTML = `<div class="msg bad">⚠ 有 ${rej.length} 行录入未装柜，共 ${res.rejectedCount || 0} 件未装：
        ${rej.map(r => `第 ${r.rowIndex + 1} 行「${escHtml(r.name)}」${escHtml(r.reason)}`).join('；')}
        </div>` + $('msg').innerHTML;
    }
    // 求解被时限截断: 柜数可能非最优, 必须说明
    if (res.truncated) {
      $('msg').innerHTML = `<div class="msg warn">⚠ 本次搜索达到时限，载具数量可能非最优（已找到 ${sol.containers.length} 个）。可减少货物件数后重算。</div>` +
        $('msg').innerHTML;
    }

    // 摘要卡片只放"全局一眼要看"的量; 分柜明细在下面的分柜指标卡里, 不重复
    $('cards').innerHTML = [
      [V.countLabel, sol.containers.length, '个'],
      ['总毛重', g.toFixed(0), 'kg'],
      ['总体积', v.toFixed(2), 'm³'],
      ['叠放件数', stackN, stackN === 0 ? '（全平铺）' : '件'],
      [V.util, (usedRatio * 100).toFixed(1), '%'],
      ['体积利用率', (volRatio * 100).toFixed(1), '%'],
      ['求解用时', state.dt ? (state.dt / 1000).toFixed(1) : '—', 's']
    ].map(([k, val, u]) =>
      `<div class="card"><div class="k">${k}</div><div class="v">${val}<small>${u}</small></div></div>`).join('');
    // 求解确定性 + 件数口径 —— 这两条不写在卡片里, 卡片会挤; 放在结果区标题下
    //   ① 求解确定性: 柜数是"本次找到的最少"还是"已证实的最少"?
    //      求解器是启发式 + 有时限, 找到 3 柜不等于 3 柜就是最优。
    //   ② 件数口径: 原始货品件数 ≠ 装载单位数(散货 N 件打成一箱算 1 个单位)。
    const rawPieces = (res.packages || []).reduce((s, p) => s + (p.pieces || 1), 0);
    const unitCount = (res.packages || []).length;
    const lb = res.lowerBound || 0;
    const proved = !!res.provedOptimal;
    const certainty = proved
      ? `已达下界（${lb}），${V.countLabel.replace('数', '')}数可证明为最少`
      : (lb > 0 ? `下界 ${lb}，本次找到 ${sol.containers.length}；最少性未证明（启发式 + 时限搜索）`
                : `本次找到 ${sol.containers.length}；最少性未证明`);
    $('certainty').innerHTML =
      `<div class="certline"><span class="ct">求解确定性</span><span class="cv">${escHtml(certainty)}</span></div>` +
      `<div class="certline"><span class="ct">件数口径</span><span class="cv">原始货品 <b>${rawPieces}</b> 件 → 装载单位 <b>${unitCount}</b> 个` +
      (rawPieces !== unitCount ? `（散货按「每箱件」合并成箱）` : '') + `</span></div>`;

    // 分柜指标卡
    $('cbox').innerHTML = `<div class="sec noprint"><h2>分${V.short}指标</h2><div class="ctabs">` +
      sol.containers.map(c => {
        const m = S.metrics(c, cons);
        return `<div class="ctab">
          <div class="ctab-hd"><b>${c.tag} ${V.short}</b><span>${c.placements.length} 件 · ${m.stacked === 0 ? '全平铺' : '叠放 ' + m.stacked + ' 件'}</span></div>
          <table><tbody>
            <tr><td>${V.occ}</td><td>${m.usedL.toFixed(0)} / ${C.L} mm</td><td>${V.head}空档</td><td>${m.headGap.toFixed(0)} mm</td></tr>
            <tr><td>${V.gross}</td><td>${m.gross.toFixed(0)} / ${C.payload} kg</td><td>${V.tail}</td><td>${m.tail.toFixed(0)} mm</td></tr>
            <tr><td>${V.top}</td><td>${m.maxTop.toFixed(0)} / ${C.H} mm</td><td>木箱堆高</td><td>${m.woodMax > 0 ? m.woodMax.toFixed(0) + ' / ' + cons.woodStackMax + ' mm' : '无叠放'}</td></tr>
            <tr><td>横向重心偏中线</td><td colspan="3" class="${Math.abs(m.cogOffset) > 300 ? 'bad' : 'ok'}">${m.cogOffset.toFixed(0)} mm</td></tr>
            <tr><td>纵向重心偏中线</td><td colspan="3" class="${m.cogXOk ? 'ok' : 'bad'}">${m.cogXOffset.toFixed(0)} mm（容差 ±${m.cogBand.toFixed(0)} mm）${m.cogXOk ? ' ✓' : ' ✗'}</td></tr>
            ${(C.type === 'flatbed' && m.long) ? `<tr><td>纵向体积分布</td><td colspan="3">偏态 CV ${m.long.cv.toFixed(2)} · 前段 ${(m.long.front * 100).toFixed(0)}% / 后段 ${(100 - m.long.front * 100).toFixed(0)}% · 等效堆高 ${(m.long.minH / 1000).toFixed(2)}~${(m.long.maxH / 1000).toFixed(2)} m（${m.long.K} 段）</td></tr>` : ''}
          </tbody></table></div>`;
      }).join('') + `</div></div>`;

    // 三维装载视图: 序号与工程图同源(draw.js 的 kindSeqMap), 图上号 = 三维号
    if (view3d) {
      const c3 = sol.containers.map(c => {
        const plan = planOf(c);
        const seq = D.kindSeqMap ? D.kindSeqMap(plan) : null;
        return {
          tag: c.tag,
          items: plan.map(pl => ({
            x: pl.x, y: pl.y, z: pl.z, l: pl.l, w: pl.w, h: pl.h,
            seq: seq ? (seq.byUid.get(pl.pkg.uid) || 0) : 0,
            packType: pl.pkg.packType, name: pl.pkg.name, spec: pl.pkg.spec,
            gross: pl.pkg.gross, uid: pl.pkg.uid
          }))
        };
      });
      // 先显示面板再喂数据: setData 内部要按画布实际尺寸渲染, 面板隐藏时拿不到尺寸
      $('v3d').style.display = '';
      view3d.setData(c3, C);
    }

    // 方案对比
    const alts = res.solutions;
    $('altBox').innerHTML = alts.length >= 2 ? `
      <div class="sec noprint"><h2>备选方案对比 <span class="hint" style="font-weight:400">（点击行切换当前方案）</span></h2>
      <div class="selwrap">
      <table class="seltab">
        <thead><tr><th>方案</th><th>${V.countLabel}</th><th>叠放件数</th><th>总毛重 kg</th><th>${V.tail} mm</th><th>选择</th></tr></thead>
        <tbody>${alts.map((s, i) => {
          const gg = s.containers.reduce((a, c) => a + S.metrics(c, cons).gross, 0);
          const tt = s.containers.reduce((a, c) => a + S.metrics(c, cons).tail, 0);
          return `<tr data-i="${i}" class="${i === state.picked ? 'on' : ''}">
            <td>方案 ${'①②③④⑤⑥⑦⑧⑨⑩'[i] || (i + 1)}</td><td>${s.containers.length}</td>
            <td>${s.stacked}</td><td>${gg.toFixed(0)}</td><td>${tt.toFixed(0)}</td>
            <td>${i === state.picked ? '<span class="tagpill">当前</span>' : '点击切换'}</td></tr>`;
        }).join('')}</tbody>
      </table></div></div>` : '';

    // 校验
    const checks = sol.checks || [];
    const bad = checks.filter(c => !c.ok);
    $('checkBox').innerHTML = `<div class="sec noprint">
      <h2>数据校验</h2>
      <div class="chkwrap"><ul class="chklist">${checks.map(c =>
        `<li><span class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✗'}</span> ${escHtml(c.name)}
         ${c.detail ? `<span style="color:var(--ink3)">（${escHtml(c.detail)}）</span>` : ''}</li>`).join('')}</ul></div></div>`;

    // 工程图
    $('sheets').innerHTML = '';
    state.svgs = [];
    state.actualScale = 0;
    // 图纸按柜分段绘制: 单柜件数过多时, 一张 A3 只画柜内一段(分区放大图),
    // 各段图号全局连排 —— 否则几十个圈号挤在一张图上, 谁是谁根本认不出。
    const segAll = sol.containers.map(c => ({ c: c, plan: planOf(c) }));
    // 总页数 = 分段图 + 局部放大图(小件簇另出放大图, 圈号才排得开)
    const segCounts = segAll.map(sp => D.sheetCount(C, sp.plan, MAX_SEQ_PER_SHEET, +$('scale').value));
    const totalSheets = segCounts.reduce((a, b) => a + b, 0);
    let sheetNo = 0;
    segAll.forEach(sp => {
      const c = sp.c;
      const m = S.metrics(c, cons);
      const base = sheetMeta(C, c.tag, sheetNo + 1, totalSheets);
      const sheets = D.renderSheets(C, sp.plan, cons, base, MAX_SEQ_PER_SHEET, sheetNo, totalSheets);
      sheetNo += sheets.length;
      sheets.forEach(sh => {
        const key = sh.key;
        const svg = sh.svg;
        // draw.js 会把实际出图比例回写进 meta (可能因版面降级而不同于用户请求值)
        state.actualScale = sh.meta.actualScale || state.actualScale;
        state.svgs.push({ tag: key, svg });
        const div = document.createElement('div');
        div.className = 'sheet';
        const segNote = sh.seg
          ? ` · 第 ${sh.seg.i}/${sh.seg.n} 段 (x=${sh.seg.x0.toFixed(0)}~${sh.seg.x1.toFixed(0)})` : '';
        div.innerHTML = `<div class="hd"><h3>${c.tag} ${V.short} 工程图</h3>
        <span class="spacer"></span>
        <span class="meta">${c.placements.length} 件${segNote} · ${V.occ} ${m.usedL.toFixed(0)}/${C.L} mm ·
          毛重 ${m.gross.toFixed(0)} kg · 纵向重心偏 ${m.cogXOffset.toFixed(0)} mm（±${m.cogBand.toFixed(0)}）${m.cogXOk ? '✓' : '✗'}</span>
        <button class="btn" data-act="zoom" data-svg="${key}">放大查看</button>
        <button class="btn" data-act="svg" data-svg="${key}">SVG</button>
        <button class="btn" data-act="png" data-svg="${key}">PNG</button></div>
        <div class="bd">${svg}</div>`;
        $('sheets').appendChild(div);
      });
    });
    document.querySelectorAll('#sheets .bd svg').forEach(s => {
      s.removeAttribute('width'); s.removeAttribute('height');
      s.style.width = '100%'; s.style.height = 'auto';
    });
    document.querySelectorAll('#sheets .bd').forEach(bd => {
      bd.addEventListener('click', e => {
        if (e.target.closest('button')) return;
        const svg = bd.querySelector('svg');
        if (svg) openLightbox(svg.outerHTML);
      });
    });
    document.querySelectorAll('#sheets button[data-act]').forEach(b =>
      b.addEventListener('click', () => {
        const it = state.svgs.find(x => x.tag === b.dataset.svg);
        if (!it) return;
        if (b.dataset.act === 'svg') download(`${V.fileTag}_${it.tag}_工程标准.svg`, it.svg, 'image/svg+xml');
        else if (b.dataset.act === 'png') exportPng(it.svg, `${V.fileTag}_${it.tag}_工程标准.png`);
        else openLightbox(it.svg);
      }));
    document.querySelectorAll('#altBox tr[data-i]').forEach(tr =>
      tr.addEventListener('click', () => {
        state.picked = +tr.dataset.i;
        renderResult(C, cons, res);
      }));

    $('exportBar').style.display = 'flex';
    buildPrintArea(sol, C, cons);
  }

  function buildPrintArea(sol, C, cons) {
    const pa = $('printArea');
    pa.innerHTML = '';
    // 记录本次打印区的口径, 供 ensurePrintAreaFresh 判断是否过期
    state.printAreaKey = printAreaKey(sol);
    // 图纸页 (A3 横向原图 420×297)
    // 打印区与屏幕一致: 同样按段拆图, 图号全局连排
    const pSegs = sol.containers.map(c => ({ c: c, plan: planOf(c) }));
    const pCounts = pSegs.map(sp => D.sheetCount(C, sp.plan, MAX_SEQ_PER_SHEET, +$('scale').value));
    const pTotal = pCounts.reduce((a, b) => a + b, 0);
    let pNo = 0;
    pSegs.forEach(sp => {
      const c = sp.c;
      const base = sheetMeta(C, c.tag, pNo + 1, pTotal);
      const sheets = D.renderSheets(C, sp.plan, cons, base, MAX_SEQ_PER_SHEET, pNo, pTotal);
      pNo += sheets.length;
      sheets.forEach(sh => {
        state.actualScale = sh.meta.actualScale || state.actualScale;
        const d = document.createElement('div');
        d.className = 'printpage sheetpage';
        d.innerHTML = sh.svg;
        pa.appendChild(d);
      });
    });
    // 装柜明细表页 (随所选纸张尺寸, 铺满整页)
    // 明细表页是"附加产物": 万一它生成失败, 不能连累上面的图纸页一起没掉
    try {
      buildTablePages(sol, C, cons, pa);
    } catch (e) {
      console.error('明细表页生成失败：', e);
      toast('明细表页生成失败，图纸不受影响：' + escHtml(e.message || e), 'bad');
    }
    pa.querySelectorAll('.printpage.sheetpage svg').forEach(s => {
      s.removeAttribute('width'); s.removeAttribute('height');
      s.style.width = '420mm'; s.style.height = '297mm';
    });
    pa.querySelectorAll('.printpage.tablepage svg').forEach(s => {
      s.removeAttribute('width'); s.removeAttribute('height');
      const vb = (s.getAttribute('viewBox') || '').split(/\s+/).map(Number);
      s.style.width = (vb[2] || 210) + 'mm';
      s.style.height = (vb[3] || 297) + 'mm';
    });
  }

  /** 装柜明细表: 每柜一份, 件数多时自动分页 */
  function buildTablePages(sol, C, cons, pa) {
    const V = vehOf(C.type);
    const pk = ($('prPaper') && $('prPaper').value) || 'A3L';
    const P = PAPER[pk] || PAPER.A3L;
    // 先算每柜的明细行数与每页行数, 得到全册页序(页眉要标"本柜第 N/M 页"和"全册第 K/T 页")
    const perPage = D.tableRowsPerPage({ w: P.wMm, h: P.hMm });
    // 页数 = 明细栏(按种类)与坐标表(逐件)两表分页数的较大者
    const pageCounts = sol.containers.map(c => {
      const kk = D.countKinds(planOf(c));
      return Math.max(1, Math.ceil(kk / perPage), Math.ceil(c.placements.length / perPage));
    });
    const bookTotal = pageCounts.reduce((a, b) => a + b, 0);
    let bookIndex = 0;
    sol.containers.forEach((c, ci) => {
      const m = S.metrics(c, cons);
      // 明细栏(按规格种类) + 坐标表(逐件起点) —— 图上每个件框都有号(同种重复标同一号), 定位靠坐标表
      const planAll = c.placements.map(p => ({
        pkg: { uid: p.pkg.uid, name: p.pkg.name, spec: p.pkg.spec || '', packType: p.pkg.packType,
               gross: p.pkg.gross, l: p.pkg.l, w: p.pkg.w, h: p.pkg.h },
        x: p.x, y: p.y, z: p.z, l: p.l, w: p.w, h: p.h, rot: p.rot
      }));
      const seqMap = new Map();
      planAll.forEach(pp => {
        const k = D.kindKeyOf(pp);
        if (!seqMap.has(k)) seqMap.set(k, seqMap.size + 1);
      });
      const kinds = [], items = [], seen = {};
      planAll.forEach(pp => {
        const seq = seqMap.get(D.kindKeyOf(pp));
        let kd = kinds.find(x => x.seq === seq);
        if (!kd) {
          kd = { seq, name: pp.pkg.name || '—', spec: pp.pkg.spec, pack: pp.pkg.packType,
                 dim: `${pp.l}×${pp.w}×${pp.h}`, qty: 0, gross: pp.pkg.gross, cbm: 0 };
          kinds.push(kd);
        }
        kd.qty++;
        kd.cbm = +(kd.cbm + (pp.pkg.l * pp.pkg.w * pp.pkg.h / 1e9)).toFixed(2);
        seen[seq] = (seen[seq] || 0) + 1;
        items.push({ seq, no: seen[seq], x: pp.x, y: pp.y, z: pp.z,
                     mode: (pp.z > 0 ? '叠放' : '平铺') + (pp.rot ? ' 旋转' : '') });
      });
      kinds.sort((a, b) => a.seq - b.seq);
      const summary = [
        `${c.tag} ${V.short}：${c.placements.length} 件，${V.occ} ${m.usedL.toFixed(0)}/${C.L} mm，` +
        `${V.tail} ${m.tail.toFixed(0)} mm，${V.gross} ${m.gross.toFixed(0)}/${C.payload} kg，` +
        `${V.top} ${m.maxTop.toFixed(0)}/${C.H} mm`,
        `纵向重心偏中线 ${m.cogXOffset.toFixed(0)} mm（容差 ±${m.cogBand.toFixed(0)} mm，${m.cogXOk ? '合格' : '超差'}）　` +
        `横向重心偏中线 ${m.cogOffset.toFixed(0)} mm　体积 ${m.vol.toFixed(2)} m³　叠放 ${m.stacked} 件`
      ];
      const pages = D.drawTableSheets({
        kinds, items,
        size: { w: P.wMm, h: P.hMm },
        meta: {
          title: `${c.tag} ${V.short} ${V.tbl}`,
          project: $('proj').value, projectNo: $('projNo').value, date: $('date').value,
          vehName: C.name, summary,
          pageIndex: ci + 1, pageTotal: sol.containers.length,
          bookIndex, bookTotal
        }
      });
      bookIndex += pageCounts[ci];
      pages.forEach(svg => {
        const d = document.createElement('div');
        d.className = 'printpage tablepage';
        d.innerHTML = svg;
        pa.appendChild(d);
      });
    });
  }

  /* ------------------------------ 打印 / 导出 PDF ------------------------------ */
  const PAPER = {
    A3L: { cls: 'pr-A3L', page: 'A3 landscape', wMm: 420, hMm: 297, label: 'A3 横向' },
    A4L: { cls: 'pr-A4L', page: 'A4 landscape', wMm: 297, hMm: 210, label: 'A4 横向' },
    A4P: { cls: 'pr-A4P', page: 'A4 portrait', wMm: 210, hMm: 297, label: 'A4 纵向' }
  };
  /** 按选择切换纸张与内容; 打印前调用 */
  function applyPrintMode() {
    ensurePrintAreaFresh();
    const pk = ($('prPaper') && $('prPaper').value) || 'A3L';
    const ck = ($('prContent') && $('prContent').value) || 'sheets';
    const P = PAPER[pk] || PAPER.A3L;
    const body = document.body;
    body.classList.remove('pr-A3L', 'pr-A4L', 'pr-A4P');
    body.classList.add(P.cls);
    body.classList.remove('pr-sheets', 'pr-tables', 'pr-both');
    body.classList.add(ck === 'sheets' ? 'pr-sheets' : ck === 'tables' ? 'pr-tables' : 'pr-both');
    // @page 尺寸必须按纸张切换: 动态改写一段 <style>
    let st = document.getElementById('printPageSize');
    if (!st) {
      st = document.createElement('style');
      st.id = 'printPageSize';
      document.head.appendChild(st);
    }
    st.textContent = `@media print{@page{size:${P.page};margin:0}}`;
    updateScaleNotes(P);
    return { P, ck };
  }
  /** A4 缩印时附比例说明: 打印件不再是 1:S, 不得据以量取尺寸 */
  function updateScaleNotes(P) {
    const pa = $('printArea');
    pa.querySelectorAll('.printnote').forEach(n => n.remove());
    const on = $('prScaleNote') && $('prScaleNote').checked;
    if (!on || P.cls === 'pr-A3L') return;
    // 必须用"实际出图比例", 不能用下拉框里的"用户请求比例" ——
    // 版面放不下时 draw.js 会自动降级(如 45HQ: 请求 1:45 → 实际 1:50),
    // 用请求值算出来的缩印比例两个数都会错。
    const S = Math.max(1, Math.round(state.actualScale || +$('scale').value || 45));
    const factor = P.cls === 'pr-A4L' ? 270 / 420 : 186 / 420;   // 缩印后图纸占位宽 / A3 原宽
    const realS = Math.round(S / factor);
    const note = document.createElement('div');
    note.className = 'printnote';
    note.textContent = `本图由 A3 原图（比例 1:${S}）缩印于 ${P.label}，` +
      `打印件实际比例约 1:${realS}，不得据打印件量取尺寸；尺寸请以 A3 原图为准。`;
    pa.querySelectorAll('.printpage.sheetpage').forEach(pg => pg.appendChild(note));
  }
  /** 打印区口径标识: 纸张 + 内容 + 所选方案 + 载具 —— 任一变化都要重建 */
  function printAreaKey(sol) {
    const pk = ($('prPaper') && $('prPaper').value) || 'A3L';
    const ck = ($('prContent') && $('prContent').value) || 'sheets';
    const C = getContainer();
    return [pk, ck, state.picked, C.type, C.L, C.W, C.H, sol ? sol.containers.length : 0].join('|');
  }
  /** 若打印区与当前口径不符, 重建一次 */
  function ensurePrintAreaFresh() {
    if (!state.result) return;
    const sol = state.result.solutions[state.picked] || state.result.best;
    if (!sol) return;
    if (state.printAreaKey === printAreaKey(sol)) return;
    buildPrintArea(sol, getContainer(), getCons());
  }

  /** 收集要导出的页面 (按内容选择); 图纸按所选纸张摆放, 明细表铺满整页 */
  function collectPdfPages() {
    // 明细表页的版面随纸张尺寸变化, 所以导出前必须保证打印区是按当前纸张重建过的。
    // 下拉框的 change 事件会重建, 但程序化改值(如自动化脚本/预设恢复)可能不触发,
    // 这里按 (纸张, 内容, 方案) 比对, 发现过期就重建一次。
    ensurePrintAreaFresh();
    const ck = ($('prContent') && $('prContent').value) || 'sheets';
    const pk = ($('prPaper') && $('prPaper').value) || 'A3L';
    const P = PAPER[pk] || PAPER.A3L;
    const wantSheets = ck !== 'tables';
    const wantTables = ck !== 'sheets';
    const out = [];
    if (wantSheets) {
      // 图纸为 A3 横向原图; A4 时按比例缩印居中
      const w = P.cls === 'pr-A3L' ? 420 : (P.cls === 'pr-A4L' ? 270 : 186);
      const h = w * 297 / 420;
      const place = {
        x: (P.wMm - w) / 2,
        y: P.cls === 'pr-A3L' ? 0 : (P.hMm - h) / 2,
        w, h
      };
      state.svgs.forEach(s => out.push({
        svg: s.svg, svgWmm: 420, svgHmm: 297,
        pageWmm: P.wMm, pageHmm: P.hMm, place
      }));
    }
    if (wantTables) {
      const pa = $('printArea');
      pa.querySelectorAll('.printpage.tablepage svg').forEach(svg => {
        const vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
        const w = vb[2] || 210, h = vb[3] || 297;
        out.push({
          svg: svg.outerHTML, svgWmm: w, svgHmm: h,
          pageWmm: w, pageHmm: h, place: { x: 0, y: 0, w, h }
        });
      });
    }
    return out;
  }
  function openLightbox(svgStr) {
    const inner = $('lbInner');
    inner.innerHTML = svgStr;
    const svg = inner.querySelector('svg');
    if (svg) {
      svg.removeAttribute('width'); svg.removeAttribute('height');
      svg.style.width = '420mm'; svg.style.height = '297mm';
    }
    state.lb = { scale: 1, x: 0, y: 0, drag: null, moved: false, pinched: false };
    $('lightbox').classList.add('show');   // 先显示再测量, 否则量不到尺寸
    fitLightbox();
  }
  function closeLightbox() { $('lightbox').classList.remove('show'); }
  function fitLightbox() {
    const inner = $('lbInner');
    const svg = inner && inner.querySelector('svg');
    if (!svg) return;
    const r = svg.getBoundingClientRect();
    const w = r.width || 1587, h = r.height || 1123;
    const box = $('lbBody').getBoundingClientRect();
    if (!box.width || !box.height) return;
    const s = Math.min(box.width / w, box.height / h) * 0.94;
    state.lb.scale = s;
    state.lb.x = (box.width - w * s) / 2;
    state.lb.y = (box.height - h * s) / 2;
    applyLb();
  }
  function applyLb() {
    const s = state.lb;
    $('lbInner').style.transform = `translate(${s.x}px, ${s.y}px) scale(${s.scale})`;
    $('lbScale').textContent = Math.round(s.scale * 100) + '%';
  }
  /**
   * 以指定屏幕点为锚点缩放: 锚点下的图像内容保持不动, 其余部分向锚点收放。
   * anchor = {x, y} 相对 #lbBody 左上角; 缺省用视口中心。
   */
  function zoomLightbox(f, anchor) {
    const s = state.lb;
    const box = $('lbBody').getBoundingClientRect();
    const ax = anchor ? anchor.x : box.width / 2;
    const ay = anchor ? anchor.y : box.height / 2;
    const ns = Math.min(8, Math.max(0.15, s.scale * f));
    if (ns === s.scale) return;
    // 锚点下的图像坐标(未缩放空间)
    const ix = (ax - s.x) / s.scale;
    const iy = (ay - s.y) / s.scale;
    s.scale = ns;
    s.x = ax - ix * ns;
    s.y = ay - iy * ns;
    applyLb();
  }

  /* ------------------------------ 导出 ------------------------------ */
  function download(name, content, mime) {
    const blob = new Blob(['﻿' + content], { type: mime + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportPng(svgStr, filename) {
    const MM = 96 / 25.4;                      // px per mm
    const scale = 2;                           // 2 倍分辨率
    const w = 420 * MM * scale, h = 297 * MM * scale;
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      cv.toBlob(b => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = filename;
        document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        URL.revokeObjectURL(url);
      }, 'image/png');
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('PNG 导出失败，请改用 SVG 或打印 PDF', 'bad'); };
    img.src = url;
  }
  function exportCsv() {
    if (!state.result) return;
    const cons = getCons();
    const C = getContainer(), V = vehOf(C.type);
    const sol = state.result.solutions[state.picked] || state.result.best;
    // 列: 柜号 / 唯一件号 / 圈号 / 品名 / 包装 / 三维 / 起点 / 毛重 / 体积 / 摆放 / 装柜顺序
    //   唯一件号(A-18-04)与圈号(18)是两个口径: 圈号按规格种类(GB/T 4458.4),
    //   件号按物理件唯一 —— 同一规格多件时靠件号区分, 三维/图纸/坐标表都指向同一件。
    const lines = [[V.idName, '唯一件号', '圈号', '品名/内容物', '包装方式', '长mm', '宽mm', '高mm',
      '起点x(mm)', '起点y(mm)', '起点z(mm)', '毛重kg', '体积m3', '摆放方式', V.order]];
    sol.containers.forEach(c => {
      const order = c.placements.slice().sort((a, b) => b.x - a.x || a.z - b.z || a.y - b.y);
      // 件号口径与工程图/三维视图同源: draw.js 的 pieceIdMap
      const pid = (D && D.pieceIdMap) ? D.pieceIdMap(planOf(c), c.tag) : null;
      order.forEach((p, i) => {
        const rot = (p.l === p.pkg.w && p.w === p.pkg.l) ? '长宽旋转' : '原姿态';
        const rec = pid ? pid.get(p.pkg.uid) : null;
        lines.push([c.tag, rec ? rec.id : (c.tag + '-' + (p.pkg.uid + 1)),
          rec ? rec.seq : (p.pkg.uid + 1), p.pkg.name, p.pkg.packType,
          p.l, p.w, p.h, p.x, p.y, p.z, p.pkg.gross,
          (p.pkg.l * p.pkg.w * p.pkg.h / 1e9).toFixed(2),
          (p.z > 0 ? '叠放' : '平铺(落地)') + ' ' + rot, i + 1]);
      });
    });
    download(V.csvName, lines.map(r => r.join(',')).join('\r\n'), 'text/csv');
  }
  function exportReport() {
    if (!state.result) return;
    const C = getContainer(), cons = getCons(), V = vehOf(C.type);
    const sol = state.result.solutions[state.picked] || state.result.best;
    const L = [];
    const bar = '='.repeat(78);
    L.push(bar);
    L.push(V.reportTitle);
    L.push(`项目: ${$('proj').value}    载具: ${C.name} ${V.long} ${C.L}×${V.wide} ${C.W}×${V.high} ${C.H} mm, 载重 ${C.payload} kg`);
    L.push(bar, '');
    L.push(`[1] 方案汇总 (共 ${sol.containers.length} ${V.unit})`);
    sol.containers.forEach(c => {
      const m = S.metrics(c, cons);
      L.push(`  ${c.tag} ${V.short}: ${c.placements.length} 件 | ${V.occ} ${m.usedL.toFixed(0)}/${C.L} mm | ` +
        `${V.head}空档 ${m.headGap.toFixed(0)} mm | 尾留 ${m.tail.toFixed(0)} mm | ` +
        `${V.gross} ${m.gross.toFixed(0)}/${C.payload} kg | ` +
        `体积 ${m.vol.toFixed(2)} m³ | 叠放 ${m.stacked} 件 | ${V.top} ${m.maxTop.toFixed(0)} mm | ` +
        `木箱堆高 ${m.woodMax > 0 ? m.woodMax.toFixed(0) + '/' + cons.woodStackMax + ' mm' : '无叠放'} | 横向重心偏中线 ${m.cogOffset.toFixed(0)} mm | ` +
        `纵向重心偏中线 ${m.cogXOffset.toFixed(0)} mm (容差 ±${m.cogBand.toFixed(0)} mm, ${m.cogXOk ? 'PASS' : 'FAIL'})`);
    });
    L.push('', '[2] 逐项校验');
    (sol.checks || []).forEach(c => L.push(`  [${c.ok ? 'PASS' : 'FAIL'}] ${c.name}` + (c.detail ? `  (${c.detail})` : '')));
    L.push('', '[3] 几何方案声明');
    L.push('  本报告仅为几何装载方案 (位置 / 体积 / 重量 / 重心坐标)，不含绑扎强度、轴荷分配与');
    L.push('  重心稳定性验算。装车前须另行核算，并按当地规定与承运人要求绑扎加固。');
    L.push('', `[校验结论] 通过 ${(sol.checks || []).filter(c => c.ok).length} 项, ` +
      `失败 ${(sol.checks || []).filter(c => !c.ok).length} 项`);
    L.push(bar);
    download(V.reportName, L.join('\n'), 'text/plain');
  }

  /* ------------------------------ 初始化 ------------------------------ */
  function init() {
    // 升级清理: 旧版本缓存可能存有真实客户数据, 一律删除, 不再自动恢复
    try { localStorage.removeItem('packing_app_state_v1'); } catch (e) {}

    // 三维装载视图: 有模块才建(单文件包里也有), 没有就静默跳过
    if (V3 && V3.View3D && $('v3d')) {
      try { view3d = new V3.View3D($('v3d')); } catch (e) { view3d = null; }
      $('v3d').style.display = 'none';
      let rzT = null;
      window.addEventListener('resize', () => {
        clearTimeout(rzT);
        rzT = setTimeout(() => { if (view3d) view3d.render(); }, 160);
      });
    }

    const box = $('stackTypes');
    box.innerHTML = ['木箱', '铁托', '铁架', '纸箱'].map(t =>
      `<label class="chk" style="margin:0"><input type="checkbox" value="${t}"${t === '木箱' ? ' checked' : ''}>${t}</label>`).join('');

    // 恢复上次录入 (无缓存时保持空白, 不预填任何内容)
    const saved = loadState();
    if (saved && saved.rows && saved.rows.length) {
      state.rows = saved.rows;
      applyParams(saved.params);
      renderRows();
      $('saveHint').textContent = '已恢复上次录入 (' + new Date(saved.ts).toLocaleString('zh-CN', { hour12: false }) + ')';
      toast('已恢复上次录入的货物明细与参数，可直接点「计算装箱方案」。', 'info');
    } else {
      state.rows = [blankRow()];
      renderRows();
    }

    // 参数联动
    $('cPreset').addEventListener('change', () => { applyPreset(); renderRows(); scheduleSave(); });
    ['cL', 'cW', 'cH', 'cPayload'].forEach(id =>
      $(id).addEventListener('input', () => { $('cPreset').value = 'custom'; renderRows(); scheduleSave(); }));
    PARAM_IDS.forEach(id => { const el = $(id); if (el) el.addEventListener('input', scheduleSave); });
    document.querySelectorAll('#stackTypes input').forEach(i => i.addEventListener('change', scheduleSave));

    // 表格操作
    $('btnAdd').addEventListener('click', () => { state.rows.push(blankRow()); renderRows(); scheduleSave(); });
    // 清空/覆盖都留一份快照 —— 手滑一下不该找不回整张表
    let undoSnap = null;
    function pushUndo() {
      undoSnap = { rows: state.rows.map(r => Object.assign({}, r)),
                   params: collectParams() };
    }
    function offerUndo(label) {
      if (!undoSnap) return;
      const snap = undoSnap; undoSnap = null;
      const box = $('msg');
      const d = document.createElement('div');
      d.className = 'msg info';
      d.innerHTML = `<span>${escHtml(label)}</span> ` +
        `<button class="btn tiny" id="btnUndo" type="button">撤销</button>`;
      box.insertBefore(d, box.firstChild);
      const btn = d.querySelector('#btnUndo');
      btn.addEventListener('click', () => {
        state.rows = snap.rows;
        applyParams(snap.params);
        renderRows(); scheduleSave();
        if (d.parentNode) d.remove();
        toast('已撤销，恢复上一份录入', 'ok');
      });
      setTimeout(() => { if (d.parentNode) d.remove(); }, 15000);
    }
    $('btnClear').addEventListener('click', () => {
      if (!state.rows.some(r => r.name || r.l)) return;
      pushUndo();
      state.rows = [blankRow()]; renderRows(); clearSaved();
      $('cards').innerHTML = ''; $('sheets').innerHTML = ''; $('cbox').innerHTML = '';
      $('altBox').innerHTML = ''; $('checkBox').innerHTML = ''; $('exportBar').style.display = 'none';
      $('certainty').innerHTML = '';
      $('msg').innerHTML = '';
      if (view3d) { view3d.setData([], null); $('v3d').style.display = 'none'; }
      offerUndo('已清空货物明细');
    });
    $('btnDemo').addEventListener('click', () => {
      // 已有录入内容时先确认: 旧版直接覆盖且写回 localStorage, 手滑一下就找不回来了
      const hasData = state.rows.some(r => r.name || r.l);
      if (hasData && !confirm('载入演示数据会覆盖当前已录入的货物明细，确定继续？')) return;
      if (hasData) pushUndo();
      state.rows = DEMO.map(d => Object.assign({}, d));
      if (!$('date').value) $('date').value = todayStr();
      renderRows(); scheduleSave(); solve();
    });
    $('btnSolve').addEventListener('click', solve);
    $('btnSolve2').addEventListener('click', solve);
    $('btnReset').addEventListener('click', () => {
      state.rows = [blankRow()]; renderRows(); clearSaved();
      toast('已清空明细与本地缓存', 'ok');
    });

    // 粘贴导入
    $('tableWrap').addEventListener('paste', handlePaste);
    $('btnPaste').addEventListener('click', async () => {
      try {
        const txt = await navigator.clipboard.readText();
        const grid = parseTsv(txt);
        if (!grid.length) { toast('剪贴板里没有表格数据', 'bad'); return; }
        const res = rowsFromGrid(grid);
        if (!res.rows.length) { toast('剪贴板里没有可识别的表格数据', 'bad'); return; }
        applyImport(res);
      } catch (e) { toast('浏览器不允许直接读剪贴板，请在明细表内按 Ctrl+V 粘贴', 'bad'); }
    });

    // 目标切换
    document.querySelectorAll('input[name=obj]').forEach(r =>
      r.addEventListener('change', () => {
        scheduleSave();
        if (!state.result || !state.result.solutions.length) return;
        const C = getContainer(), cons = getCons();
        state.picked = pickByObjective(state.result.solutions, getObjective());
        renderResult(C, cons, state.result);
      }));

    // 打印选项: 纸张/内容/说明变化 → 重建明细表页 (明细表随纸张尺寸变化)
    ['prPaper', 'prContent', 'prScaleNote'].forEach(id => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => {
        if (!state.result) return;
        const sol = state.result.solutions[state.picked] || state.result.best;
        if (!sol) return;
        const C = getContainer(), cons = getCons();
        buildPrintArea(sol, C, cons);
        applyPrintMode();
      });
    });

    // 导出
    $('btnPrint').addEventListener('click', () => { applyPrintMode(); window.print(); });
    $('btnPdf').addEventListener('click', async () => {
      if (!state.svgs.length) { toast('请先计算装箱方案', 'bad'); return; }
      const btn = $('btnPdf');
      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = '生成中…';
      try {
        const pages = collectPdfPages();
        const V0 = vehOf(getContainer().type);
        const r = await window.AtlasPdf.exportPdf(pages, `${V0.fileTag}_工程图与明细表.pdf`);
        toast(`已导出 <b>${r.pages}</b> 页 PDF（${(r.bytes / 1024 / 1024).toFixed(2)} MB）`, 'ok');
      } catch (e) {
        toast('PDF 导出失败：' + escHtml(e.message || e), 'bad');
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });
    $('btnCsv').addEventListener('click', exportCsv);
    $('btnReport').addEventListener('click', exportReport);
    $('btnPngAll').addEventListener('click', () => {
      if (!state.svgs.length) return;
      const V0 = vehOf(getContainer().type);
      state.svgs.forEach((s, i) => setTimeout(() => exportPng(s.svg, `${V0.fileTag}_${s.tag}_工程标准.png`), i * 800));
    });

    // 灯箱
    // 触屏设备把提示文案换成手势说法(滚轮/Esc 在手机上没有对应操作)
    if (navigator.maxTouchPoints > 0 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)) {
      const h = $('lbHint');
      if (h) h.textContent = '双指捏合缩放 · 单指拖动平移 · 点空白关闭';
    }
    // 触屏没有 Ctrl+Enter / Esc, 侧栏快捷键提示要换成触屏说法
    (function () {
      const kh = $('kbdHint');
      if (!kh) return;
      const touch = navigator.maxTouchPoints > 0 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      // 触屏(含带触摸屏的笔记本)两种说法都留着, 别把键盘快捷键提示藏掉
      if (touch) kh.textContent = '点「计算装箱方案」或按 Ctrl+Enter 计算；大图双指缩放，点空白关闭。';
      else kh.textContent = 'Ctrl+Enter 计算；Esc 关闭大图。';
    })();

    // 窄屏工具条横向滚动, 提示语必须短, 否则一屏只剩提示
    (function () {
      const h = $('lbHint');
      if (!h) return;
      const mq = window.matchMedia('(max-width:600px)');
      const set = () => {
        if (!mq.matches) return;
        if (!h.dataset.wide) h.dataset.wide = h.textContent;
        h.textContent = '双指缩放 · 单指平移';
      };
      set();
      if (mq.addEventListener) mq.addEventListener('change', set);
    })();
    $('lbClose').addEventListener('click', closeLightbox);
    $('lightbox').addEventListener('click', e => { if (e.target === $('lightbox')) closeLightbox(); });
    // 「点空白关闭」: 空白区其实属于 #lbBody (它铺满整屏), 点击落在 #lightbox 身上
    // 永远不会触发 —— 必须单独判断 lbBody 且排除拖动/捏合后的误触。
    $('lbBody').addEventListener('click', e => {
      if (e.target !== $('lbBody')) return;      // 点在图纸上不关
      if (state.lb.moved) return;                 // 刚拖过图不关(那是平移)
      if (state.lb.pinched) return;               // 刚捏合过不关
      closeLightbox();
    });
    $('lbZoomIn').addEventListener('click', () => zoomLightbox(1.25));
    $('lbZoomOut').addEventListener('click', () => zoomLightbox(1 / 1.25));
    $('lbFit').addEventListener('click', fitLightbox);
    $('lbOne').addEventListener('click', () => {
      state.lb.scale = 1;
      const box = $('lbBody').getBoundingClientRect();
      const inner = $('lbInner').querySelector('svg');
      const r = inner ? inner.getBoundingClientRect() : null;
      const w = (r ? r.width / state.lb.scale : 0) || 1587;
      const h = (r ? r.height / state.lb.scale : 0) || 1123;
      state.lb.x = (box.width - w) / 2;
      state.lb.y = (box.height - h) / 2;
      applyLb();
    });
    $('lbPng').addEventListener('click', () => {
      const svg = $('lbInner').querySelector('svg');
      if (svg) exportPng(svg.outerHTML, `${vehOf(getContainer().type).fileTag}_工程标准.png`);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeLightbox();
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); solve(); }
    });
    // 滚轮以鼠标所在位置为锚点缩放
    $('lbBody').addEventListener('wheel', e => {
      e.preventDefault();
      const box = $('lbBody').getBoundingClientRect();
      zoomLightbox(e.deltaY < 0 ? 1.12 : 1 / 1.12, { x: e.clientX - box.left, y: e.clientY - box.top });
    }, { passive: false });
    /* 触屏: 单指拖动平移, 双指捏合缩放(锚点 = 两指中点)。
       桌面端鼠标沿用原来的 mousedown/mousemove 逻辑, 两套并存互不干扰。 */
    const lbPts = new Map();      // pointerId -> {x, y}
    let lbPinch = null;           // {d0, mx0, my0}
    $('lbBody').addEventListener('pointerdown', e => {
      state.lb.moved = false; state.lb.pinched = false;   // 每次新手势重置"是否动过"
      if (e.pointerType === 'mouse') return;   // 鼠标交给下面那套
      lbPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (lbPts.size === 2) {
        const it = [...lbPts.values()];
        const box = $('lbBody').getBoundingClientRect();
        const mx = (it[0].x + it[1].x) / 2, my = (it[0].y + it[1].y) / 2;
        // 锚点 = 捏合开始时两指中点压住的那个图像点(未缩放空间坐标),
        // 之后每帧按 d/d0 反解平移, 让它始终投影在当前两指中点上。
        lbPinch = {
          d0: Math.max(1, Math.hypot(it[0].x - it[1].x, it[0].y - it[1].y)),
          s0: state.lb.scale,
          ix: (mx - box.left - state.lb.x) / state.lb.scale,
          iy: (my - box.top - state.lb.y) / state.lb.scale
        };
        state.lb.drag = null;
        state.lb.pinched = true;      // 捏合过 -> 抬手后的那次点击不算"点空白"
      } else if (lbPts.size === 1) {
        state.lb.drag = { x: e.clientX, y: e.clientY, ox: state.lb.x, oy: state.lb.y };
      }
      try { $('lbBody').setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
    });
    $('lbBody').addEventListener('pointermove', e => {
      if (e.pointerType === 'mouse') return;
      const rec = lbPts.get(e.pointerId);
      if (!rec) return;
      rec.x = e.clientX; rec.y = e.clientY;
      const box = $('lbBody').getBoundingClientRect();
      if (lbPinch && lbPts.size >= 2) {
        const it = [...lbPts.values()];
        const d = Math.hypot(it[0].x - it[1].x, it[0].y - it[1].y);
        const mx = (it[0].x + it[1].x) / 2, my = (it[0].y + it[1].y) / 2;
        // 以「捏合开始时的锚点图像点」为准反解: 缩放比取绝对值 d/d0,
        // 平移量让锚点图像点始终落在当前两指中点, 不会缩着缩着跑掉。
        const ns = Math.min(8, Math.max(0.15, lbPinch.s0 * (d / lbPinch.d0)));
        state.lb.scale = ns;
        state.lb.x = (mx - box.left) - lbPinch.ix * ns;
        state.lb.y = (my - box.top) - lbPinch.iy * ns;
        applyLb();
        e.preventDefault();
        return;
      }
      const dr = state.lb.drag;
      if (!dr) return;
      state.lb.x = dr.ox + (e.clientX - dr.x);
      state.lb.y = dr.oy + (e.clientY - dr.y);
      state.lb.moved = true;          // 平移过 -> 抬手后的那次点击不算"点空白"
      applyLb();
      e.preventDefault();
    });
    const lbEnd = e => {
      const wasPinch = lbPts.size >= 2;
      lbPts.delete(e.pointerId);
      if (lbPts.size < 2) lbPinch = null;
      if (lbPts.size === 0) state.lb.drag = null;
      else if (wasPinch) {
        // 捏合中抬起一根手指: 剩下的那根按当前落点重新起拖, 不跳变也不误拖
        const it = [...lbPts.values()][0];
        state.lb.drag = { x: it.x, y: it.y, ox: state.lb.x, oy: state.lb.y };
      }
    };
    $('lbBody').addEventListener('pointerup', lbEnd);
    $('lbBody').addEventListener('pointercancel', lbEnd);
    $('lbInner').addEventListener('mousedown', e => {
      state.lb.drag = { x: e.clientX, y: e.clientY, ox: state.lb.x, oy: state.lb.y };
      state.lb.moved = false; state.lb.pinched = false;
      e.preventDefault();
    });
    window.addEventListener('mousemove', e => {
      const d = state.lb.drag;
      if (!d) return;
      state.lb.x = d.ox + (e.clientX - d.x);
      state.lb.y = d.oy + (e.clientY - d.y);
      state.lb.moved = true;   // 鼠标拖过图 -> 松手后的那次 click 不算"点空白"
      applyLb();
    });
    window.addEventListener('mouseup', () => { state.lb.drag = null; });

    // 侧栏折叠
    $('btnFold').addEventListener('click', () => {
      document.body.classList.toggle('folded');
      $('btnFold').textContent = document.body.classList.contains('folded') ? '展开参数' : '收起参数';
    });

    /* ---------- 窄屏: 参数分组折叠 + 结果可达 ----------
       手机上侧栏参数原本占满整屏, 算完的结果被推到几千像素之外, 用户根本看不到。
       这里做两件事:
         1) 每个参数分组 (legend) 可点折叠, 窄屏默认全部折叠, 侧栏高度大幅下降;
         2) 算完后把结果区滚进视野, 并在结果区顶部给一条「回到参数」的返回路。 */
    (function () {
      const groups = Array.from(document.querySelectorAll('.side fieldset'));
      // 判定跟"页面是否切成上下堆叠"一致 (900px), 而不是 1080px ——
      // 901~1200px 是左右分栏, 参数与结果并排, 不该折叠也不该滚动
      const NARROW = '(max-width:900px)';
      const KEY = 'atlas_group_state_v1';
      const isNarrow = () => window.matchMedia(NARROW).matches;
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }

      groups.forEach((fs, i) => {
        const lg = fs.querySelector('legend');
        if (!lg) return;
        lg.setAttribute('tabindex', '0');
        lg.setAttribute('role', 'button');
        const key = fs.querySelector('legend').textContent.trim();
        const toggle = () => {
          const on = fs.classList.toggle('fs-collapsed');
          lg.setAttribute('aria-expanded', on ? 'false' : 'true');
          // 同步更新内存快照: 否则 resize 时 applyLayout 会拿旧快照把用户刚折叠的分组重新展开
          const st = saved || (saved = {});
          groups.forEach(g => { st[g.querySelector('legend').textContent.trim()] = g.classList.contains('fs-collapsed'); });
          try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {}
        };
        lg.addEventListener('click', toggle);
        lg.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
        });
        lg.setAttribute('aria-expanded', 'true');
      });

      // 应用状态: 有记忆用记忆; 窄屏首次访问默认折叠(除第一个外全部收起), 宽屏全部展开
      let inited = false;
      function applyLayout(force) {
        const narrow = isNarrow();
        groups.forEach((fs, i) => {
          const lg = fs.querySelector('legend');
          const key = lg.textContent.trim();
          let collapsed;
          if (!narrow) collapsed = false;              // 宽屏(含平板横屏)侧栏与结果并列, 分组始终展开
          else if (inited && !force) collapsed = fs.classList.contains('fs-collapsed');  // 缩放时保持用户当前状态
          else if (saved && typeof saved[key] === 'boolean') collapsed = saved[key];
          else collapsed = i > 0;
          fs.classList.toggle('fs-collapsed', !!collapsed);
          lg.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        });
        inited = true;
      }
      applyLayout(true);
      window.addEventListener('resize', () => { clearTimeout(applyLayout._t); applyLayout._t = setTimeout(() => applyLayout(false), 180); });

      // 算完后把结果区滚进视野 (窄屏)。
      // 用 scrollIntoView + CSS scroll-margin-top (避开 sticky header), 且落点修正两次:
      // 结果区下方还有三维/图纸陆续渲染, 页面高度会再变一次, 只滚一次会偏出目标行。
      window.__atlasScrollToResult = function () {
        if (!isNarrow()) return;
        const t = $('msg') || $('cards');
        if (!t) return;
        const go = () => { try { t.scrollIntoView({ behavior: 'auto', block: 'start' }); } catch (e) {} };
        go();
        setTimeout(go, 260);
        setTimeout(go, 700);
      };
    })();

    window.addEventListener('beforeunload', saveState);

    // ?demo=1 载入演示数据并自动计算 (便于无头截图 / 快速预览)
    if (/[?&]demo=1/.test(location.search)) {
      state.rows = DEMO.map(d => Object.assign({}, d));
      renderRows();
      applyPreset();
      setTimeout(solve, 80);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  /* 暴露内部接口: 供自动化测试与无头浏览器验证使用(不影响界面) */
  window.Atlas = { state, solve, renderRows, applyPrintMode, collectPdfPages, buildPrintArea, buildTablePages, updateScaleNotes, PAPER, get view3d() { return view3d; } };
})();
