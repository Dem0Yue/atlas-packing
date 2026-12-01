# -*- coding: utf-8 -*-
"""把 index.html + solver.js + draw.js + ui.js 打包成单个 HTML 文件 (离线可用)

用法: python build_single.py   (在项目目录下执行即可, 路径全部相对本文件)
"""
import os, re

# 用本文件所在目录, 不写死绝对路径 —— 换台机器/换个目录也能重建
D = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(D, "Atlas_单文件.html")

def read(p):
    with open(os.path.join(D, p), encoding="utf-8") as f:
        return f.read()

html = read("index.html")
solver = read("solver.js")
draw = read("draw.js")
demo = read("rows_demo.js")
pdf = read("pdf.js")
ui = read("ui.js")

# 去掉 <script src=...> 引用, 改为内联
html = re.sub(r'<script src="[^"]+"></script>\s*', "", html)
bundle = "\n".join(["<!-- ===== solver.js ===== -->", solver,
                    "<!-- ===== draw.js ===== -->", draw,
                    "<!-- ===== rows_demo.js ===== -->", demo,
                    "<!-- ===== pdf.js ===== -->", pdf,
                    "<!-- ===== ui.js ===== -->", ui])
html = html.replace("</body>", "<script>\n" + bundle + "\n</script>\n</body>")

with open(OUT, "w", encoding="utf-8") as f:
    f.write(html)
print("已生成:", OUT, f"{os.path.getsize(OUT)/1024:.1f} KB")
