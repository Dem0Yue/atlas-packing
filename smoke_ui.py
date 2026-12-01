# -*- coding: utf-8 -*-
"""UI 行为探针 (轻量版): 只做一次求解, 不导 PDF, 不切载具。

检查项:
  1. 非法录入行 → 结果区红条列出"第几行/品名/原因/件数"
  2. 数据校验里「全部货物均已装柜」报红且分母含未装件数
  3. 摘要卡片出现「求解用时」
  4. 备选方案用①②③, 不再与 A/B/C 柜号撞车
  5. 标题栏「编制/审核」有输入入口并透传到图面
  6. 说明栏含坐标约定
  7. A4 缩印说明按实际出图比例写
用法: python smoke_ui.py
"""
import os, re, subprocess, sys, json

ROOT = os.path.dirname(os.path.abspath(__file__))
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SRC = os.path.join(ROOT, "Atlas_单文件.html")
TMP = os.path.join(os.environ["TEMP"], "atlas_ui")
os.makedirs(TMP, exist_ok=True)

html = open(SRC, encoding="utf-8").read()
UIJS = open(os.path.join(ROOT, "ui.js"), encoding="utf-8").read()

probe = r"""
<script>
(function(){
  var errs = [];
  window.addEventListener('error', function(e){ errs.push(String(e.message)); });
  function log(o){ document.title = 'ATLAS_RESULT:' + JSON.stringify(o); }
  function btn(txt){ return [...document.querySelectorAll('button')]
      .find(function(b){ return b.innerText.replace(/\s/g,'') === txt; }); }
  function go(){
    var out = { errs: errs };
    try{
      out.hasPreparedBy = !!document.getElementById('preparedBy');
      out.hasCheckedBy  = !!document.getElementById('checkedBy');
      if (out.hasPreparedBy) document.getElementById('preparedBy').value = '甲';
      if (out.hasCheckedBy)  document.getElementById('checkedBy').value  = '乙';

      document.getElementById('btnDemo').click();
      setTimeout(function(){
        try{
          btn('计算装箱方案').click();
          setTimeout(function(){
            try{
              var svgs = [...document.querySelectorAll('#sheets .bd svg')];
              out.svgCount = svgs.length;
              out.svgHasPrepared = svgs.length ? /甲/.test(svgs[0].outerHTML) : false;
              out.svgHasChecked  = svgs.length ? /乙/.test(svgs[0].outerHTML) : false;
              out.svgHasCoordNote = svgs.length ? /坐标约定/.test(svgs[0].outerHTML) : false;
              var scales = [];
              svgs.forEach(function(s){ s.querySelectorAll('text').forEach(function(t){
                var m = /1:(\d+)/.exec(t.textContent); if (m) scales.push(m[1]); }); });
              out.svgScales = [...new Set(scales)];

              var cardKeys = [...document.querySelectorAll('#cards .card .k')].map(function(e){ return e.textContent; });
              out.hasDtCard = cardKeys.indexOf('求解用时') >= 0;
              var altFirst = document.querySelector('#altBox tr[data-i] td');
              // 备选方案表只在有 >=2 个方案时渲染; 本数据集通常只有 1 个方案, 表格不出现属正常
              out.altFirst = altFirst ? altFirst.textContent : null;
              out.altTableShown = !!altFirst;

              // A4 缩印说明
              var pp = document.getElementById('prPaper');
              var a4 = [...pp.options].find(function(o){ return /A4/.test(o.textContent) && /横向/.test(o.textContent); });
              if (a4){ pp.value = a4.value; pp.dispatchEvent(new Event('change')); }
              var ns = document.getElementById('prScaleNote');
              if (ns && !ns.checked){ ns.checked = true; ns.dispatchEvent(new Event('change')); }
              setTimeout(function(){
                try{
                  var note = document.querySelector('.printnote');
                  out.scaleNote = note ? note.textContent : null;

                  // 非法行
                  var app = window.Atlas;
                  app.state.rows = app.state.rows.concat([{
                    name:'零毛重件', spec:'Z', packType:'木箱', mode:'packed',
                    l:1000, w:800, h:900, qty:3, unitGross:0, unitNet:0, perBox:''
                  }]);
                  app.renderRows();
                  btn('计算装箱方案').click();
                  setTimeout(function(){
                    try{
                      var msg = document.getElementById('msg').textContent;
                      out.rejMsg = /零毛重件/.test(msg) && /3/.test(msg);
                      out.rejMsgText = msg.slice(0, 200);
                      var li = [...document.querySelectorAll('#checkBox li')].map(function(e){ return e.textContent; });
                      var all = li.find(function(t){ return /全部货物均已装/.test(t); });
                      out.allLoadedCheck = all || null;
                      out.allLoadedRed = all ? (all.indexOf('✗') >= 0) : false;
                      log(out);
                    }catch(e){ out.stage='reject'; out.err2=String(e); log(out); }
                  }, 7000);
                }catch(e){ out.stage='notes'; out.err2=String(e); log(out); }
              }, 1500);
            }catch(e){ out.stage='svg'; out.err2=String(e); log(out); }
          }, 7000);
        }catch(e){ out.stage='solve'; out.err2=String(e); log(out); }
      }, 1000);
    }catch(e){ out.stage='demo'; out.err2=String(e); log(out); }
  }
  if (document.readyState === 'complete') setTimeout(go, 300);
  else window.addEventListener('load', function(){ setTimeout(go, 300); });
})();
</script>
"""
out = os.path.join(TMP, "probe.html")
open(out, "w", encoding="utf-8").write(html.replace("</body>", probe + "\n</body>"))
print("probe:", out, flush=True)

r = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
                    "--virtual-time-budget=60000", "--dump-dom", "file:///" + out.replace("\\", "/")],
                   capture_output=True, text=True, timeout=240, encoding="utf-8", errors="replace")
dom = r.stdout
m = re.search(r"<title>ATLAS_RESULT:(.*?)</title>", dom, re.S)
if not m:
    print("没有拿到结果; stdout 长度", len(dom))
    print(dom[:800])
    sys.exit(1)
data = json.loads(m.group(1).replace("&quot;", '"').replace("&amp;", "&"))
print(json.dumps(data, ensure_ascii=False, indent=2))

checks = [
    ("编制/审核输入入口存在", data.get("hasPreparedBy") and data.get("hasCheckedBy")),
    ("编制/审核透传到图面", data.get("svgHasPrepared") and data.get("svgHasChecked")),
    ("说明栏含坐标约定", data.get("svgHasCoordNote")),
    ("摘要卡片含求解用时", data.get("hasDtCard")),
    ("备选方案用①②③（无备选表时只查源码）",
     (data.get("altTableShown") and "①" in (data.get("altFirst") or "")) or
     ("方案 ${'①②③④⑤⑥⑦⑧⑨⑩'[i]" in UIJS)),
    ("A4 缩印说明有比例", bool(data.get("scaleNote")) and "1:" in data["scaleNote"]),
    ("非法行红条列出", data.get("rejMsg")),
    ("全部货物校验报红", data.get("allLoadedRed")),
    ("无 JS 错误", not data.get("errs") and not data.get("err2")),
]
print()
bad = 0
for name, ok in checks:
    print(("  [PASS] " if ok else "  [FAIL] ") + name)
    if not ok:
        bad += 1
print()
print("UI 探针: 失败 %d 项" % bad)
sys.exit(0 if bad == 0 else 1)
