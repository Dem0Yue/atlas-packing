# -*- coding: utf-8 -*-
"""PDF 导出探针: 确认走的是 300 dpi 无损 (FlateDecode + Predictor 2), 而不是 JPEG。

做法: 在无头 Chrome 里调 AtlasPdf.buildPdfBytes() 生成字节(不触发下载),
      读回字节后检查 PDF 里的 /Filter 与图像像素尺寸。
用法: python smoke_pdf.py
"""
import os, re, subprocess, sys, json

ROOT = os.path.dirname(os.path.abspath(__file__))
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
SRC = os.path.join(ROOT, "Atlas_单文件.html")
TMP = os.path.join(os.environ["TEMP"], "atlas_pdf")
os.makedirs(TMP, exist_ok=True)

html = open(SRC, encoding="utf-8").read()

probe = r"""
<script>
(function(){
  function log(o){ document.title = 'ATLAS_RESULT:' + JSON.stringify(o); }
  function go(){
    var out = {};
    try{
      document.getElementById('btnDemo').click();
      setTimeout(function(){
        try{
          var pages = window.Atlas.collectPdfPages();
          out.nPages = pages.length;
          // 明细表页的体积列一旦算错就会出 NaN —— 肉眼在 PDF 里很难发现, 这里直接断言
          out.hasNaN = JSON.stringify(pages).indexOf('NaN') >= 0;
          window.AtlasPdf.buildPdfBytes(pages.slice(0,1)).then(function(r){
            try{
              var bin = '';
              var CH = 8192;
              for (var i=0;i<r.bytes.length;i+=CH){
                bin += String.fromCharCode.apply(null, r.bytes.subarray(i, i+CH));
              }
              out.pdfLen = r.bytes.length;
              out.pdfHead = bin.slice(0, 8);
              out.hasFlate = bin.indexOf('/FlateDecode') >= 0;
              out.hasPredictor2 = bin.indexOf('/Predictor 2') >= 0;
              out.hasDCT = bin.indexOf('/DCTDecode') >= 0;
              var m = /\/Width (\d+) \/Height (\d+)/.exec(bin);
              out.pxW = m ? +m[1] : 0;
              out.pxH = m ? +m[2] : 0;
              out.dpi = Math.round(out.pxW / (420/25.4));
              log(out);
            }catch(e){ out.err2 = String(e); log(out); }
          }).catch(function(e){ out.err = String(e); log(out); });
        }catch(e){ out.err = String(e); log(out); }
      }, 7000);
    }catch(e){ out.err = String(e); log(out); }
  }
  if (document.readyState === 'complete') setTimeout(go, 300);
  else window.addEventListener('load', function(){ setTimeout(go, 300); });
})();
</script>
"""
out = os.path.join(TMP, "probe.html")
open(out, "w", encoding="utf-8").write(html.replace("</body>", probe + "\n</body>"))

r = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--no-sandbox",
                    "--virtual-time-budget=60000", "--dump-dom", "file:///" + out.replace("\\", "/")],
                   capture_output=True, text=True, timeout=240, encoding="utf-8", errors="replace")
m = re.search(r"<title>ATLAS_RESULT:(.*?)</title>", r.stdout, re.S)
if not m:
    print("没有拿到结果; stdout 长度", len(r.stdout))
    sys.exit(1)
data = json.loads(m.group(1).replace("&quot;", '"').replace("&amp;", "&"))
print(json.dumps(data, ensure_ascii=False, indent=2))

checks = [
    ("PDF 生成成功", data.get("pdfLen", 0) > 50000),
    ("PDF 文件头正确", data.get("pdfHead") == "%PDF-1.4"),
    ("走无损 FlateDecode", data.get("hasFlate")),
    ("带 Predictor 2 预测", data.get("hasPredictor2")),
    ("不走 JPEG", not data.get("hasDCT")),
    ("栅格化 300 dpi", 295 <= (data.get("dpi") or 0) <= 305),
    ("明细表页无 NaN 数值", not data.get("hasNaN")),
]
print()
bad = 0
for name, ok in checks:
    print(("  [PASS] " if ok else "  [FAIL] ") + name)
    if not ok:
        bad += 1
print()
print("PDF 探针: 失败 %d 项" % bad)
sys.exit(0 if bad == 0 else 1)
