# -*- coding: utf-8 -*-
"""界面截图探针: 载入演示数据 → 计算 → 截图, 用于目视检查新版美术风格。
用法: python shot_ui.py [输出png] [宽] [高]
"""
import os, subprocess, sys

ROOT = os.path.dirname(os.path.abspath(__file__))
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SRC = os.path.join(ROOT, "Atlas_单文件.html")
TMP = os.path.join(os.environ["TEMP"], "atlas_shot")
os.makedirs(TMP, exist_ok=True)

out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "preview", "ui_shot.png")
W = sys.argv[2] if len(sys.argv) > 2 else "1600"
H = sys.argv[3] if len(sys.argv) > 3 else "1000"
SCROLL = sys.argv[4] if len(sys.argv) > 4 else "0"

html = open(SRC, encoding="utf-8").read()
probe = r"""
<script>
(function(){
  function btn(txt){ return [...document.querySelectorAll('button')]
      .find(function(b){ return b.innerText.replace(/\s/g,'') === txt; }); }
  window.addEventListener('load', function(){
    var d = document.getElementById('btnDemo');
    if (d) { d.click(); }
    setTimeout(function(){
      var c = btn('计算装箱方案');
      if (c) c.click();
      setTimeout(function(){
        var m = document.querySelector('.main');
        var y = parseInt(window.__SCROLL__ || '0', 10);
        if (m) m.scrollTop = y;
      }, 400);
    }, 300);
  });
})();
</script>
"""
probe_html = html.replace("</body>", probe + "</body>")
probe_html = probe_html.replace("window.__SCROLL__ || '0'", repr(SCROLL))
p = os.path.join(TMP, "shot.html")
open(p, "w", encoding="utf-8").write(probe_html)

url = "file:///" + p.replace("\\", "/")
cmd = [CHROME, "--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
       "--virtual-time-budget=25000", f"--window-size={W},{H}", f"--screenshot={out}", url]
subprocess.run(cmd, capture_output=True, timeout=180)
print(("OK  " if os.path.exists(out) else "FAIL"), out)
