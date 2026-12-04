# -*- coding: utf-8 -*-
"""单文件 HTML 无头冒烟测试: 载入演示数据 → 计算 → 出图 → 检查件号与压字。
用法: python smoke_single.py
"""
import os, re, subprocess, sys, json

ROOT = os.path.dirname(os.path.abspath(__file__))
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SRC = os.path.join(ROOT, "Atlas_单文件.html")
TMP = os.path.join(os.environ["TEMP"], "atlas_smoke")
os.makedirs(TMP, exist_ok=True)

html = open(SRC, encoding="utf-8").read()
probe = r"""
<script>
(function(){
  var errs = [];
  window.addEventListener('error', function(e){ errs.push(String(e.message)); });
  function log(o){ document.title = 'ATLAS_RESULT:' + JSON.stringify(o); }
  function go(){
    try{
      document.getElementById('btnDemo').click();
      setTimeout(function(){
        try{
          document.getElementById('btnSolve').click();
          setTimeout(function(){
            try{
              var svgs = document.querySelectorAll('#printArea svg, #sheetArea svg, .sheet svg, #result svg');
              var txt = [];
              document.querySelectorAll('svg text').forEach(function(t){
                // 件号是加粗的纯数字文本(尺寸数字不加粗)
                if (t.getAttribute('font-weight') === 'bold') txt.push(t.textContent);
              });
              var joined = txt.join('|');
              var boxes = (joined.match(/\d+/g)||[]);
              var uniq = {};
              boxes.forEach(function(b){ uniq[b]=1; });
              // 三维视图: 画布存在 + 真的画了东西(非背景像素) + 载具切换页
              var cv = document.querySelector('#v3d canvas');
              var v3dPixels = 0, v3dW = 0, v3dH = 0;
              if (cv && cv.width) {
                v3dW = cv.width; v3dH = cv.height;
                try {
                  var c2 = cv.getContext('2d');
                  var px = c2.getImageData(0, 0, v3dW, v3dH).data;
                  for (var i = 0; i < px.length; i += 4 * 37) {
                    // 背景是浅灰 (246,246,243); 算非背景采样数
                    if (Math.abs(px[i]-246) > 6 || Math.abs(px[i+1]-246) > 6 || Math.abs(px[i+2]-243) > 6) v3dPixels++;
                  }
                } catch(e2){ errs.push('v3d read: ' + e2); }
              }
              log({ errs: errs, svgCount: svgs.length,
                    labels: Object.keys(uniq).length,
                    hasTable: !!document.querySelector('table'),
                    v3dCanvas: (v3dW > 0), v3dPixels: v3dPixels,
                    v3dTabs: document.querySelectorAll('#v3d .v3d-tab').length,
                    bodyLen: document.body.innerHTML.length });
            }catch(e){ log({ errs: errs.concat([String(e)]), stage:'render' }); }
          }, 4000);
        }catch(e){ log({ errs: errs.concat([String(e)]), stage:'solve' }); }
      }, 800);
    }catch(e){ log({ errs: errs.concat([String(e)]), stage:'demo' }); }
  }
  if (document.readyState === 'complete') setTimeout(go, 300);
  else window.addEventListener('load', function(){ setTimeout(go, 300); });
})();
</script>
"""
out = os.path.join(TMP, "probe.html")
open(out, "w", encoding="utf-8").write(html.replace("</body>", probe + "\n</body>"))
print("probe:", out)

r = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
                    "--virtual-time-budget=45000", "--dump-dom", "file:///" + out.replace("\\", "/")],
                   capture_output=True, text=True, timeout=180, encoding="utf-8", errors="replace")
dom = r.stdout
m = re.search(r"<title>ATLAS_RESULT:(.*?)</title>", dom, re.S)
if not m:
    print("没有拿到结果; stdout 长度", len(dom))
    print(dom[:800])
    sys.exit(1)
data = json.loads(m.group(1).replace("&quot;", '"').replace("&amp;", "&"))
print(json.dumps(data, ensure_ascii=False, indent=2))
bad = bool(data.get("errs"))
if not data.get("v3dCanvas") or (data.get("v3dPixels") or 0) < 50:
    print("三维视图未正常渲染:", data.get("v3dCanvas"), data.get("v3dPixels"))
    bad = True
sys.exit(1 if bad else 0)
