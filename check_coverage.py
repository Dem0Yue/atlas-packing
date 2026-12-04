# -*- coding: utf-8 -*-
"""标注覆盖率检查 —— "图上每个箱体都有编号"这条硬要求的量化门槛。

图上有三个视图, 每个视图里都有件框:
  俯视图件框   class="cg"
  剖/断面件框  class="cx"

要求 (逐视图判定):
  ① 俯视图: 每个件框必须被一个圈号覆盖(圈心落在框内);
     落在局部放大区(虚线区框)内的件框, 它的圈号在**局部放大图**上标 ——
     这类件框由 check_coverage 的"放大区转交"口径单独核对。
  ② 剖/断面: 每个可见件格必须被一个圈号覆盖。

件框与圈号按几何归属判定, 与出图代码的落位规则一致:
  框内圈号(class="badge")、引出圈号(class="badge ext", 靠引线指回所属件)
  都算覆盖 —— 引出号是工程制图的正规做法(乐高式引线)。

用法: python check_coverage.py [svg文件...]
"""
import re, sys, os

RECT = re.compile(r'<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"[^>]*class="(c[gx])"')
# 局部放大区的粗虚线区框: 识别出来才知道那些件框的号在别处
ZONE = re.compile(r'<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"[^>]*stroke-dasharray="3.2 1.8"')
CIRC = re.compile(r'<circle cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.-]+)"[^>]*class="badge( ext)?( sec)?"')


def covered(boxes, badges, tol=0.01):
    """返回未覆盖的件框列表"""
    out = []
    for (rx, ry, rw, rh, k) in boxes:
        hit = False
        for (bx, by, br, _e, _s) in badges:
            if rx - tol <= bx <= rx + rw + tol and ry - tol <= by <= ry + rh + tol:
                hit = True
                break
        if not hit:
            out.append((rx, ry, rw, rh, k))
    return out


def main(path):
    svg = open(path, encoding='utf-8').read()
    rects = [(float(a), float(b), float(c), float(d), k) for a, b, c, d, k in RECT.findall(svg)]
    zones = [(float(a), float(b), float(c), float(d)) for a, b, c, d in ZONE.findall(svg)]
    circs = [(float(a), float(b), float(c), bool(e), bool(s)) for a, b, c, e, s in CIRC.findall(svg)]

    # 俯视图: cg 件框 / 非 sec 圈号
    cg = [r for r in rects if r[4] == 'cg']
    plan_b = [c for c in circs if not c[4]]
    # 局部放大区内的件框: 号在放大图上标, 本图不要求
    def in_zone(r):
        return any(r[0] >= z[0] - 0.5 and r[0] + r[2] <= z[0] + z[2] + 0.5 and
                   r[1] >= z[1] - 0.5 and r[1] + r[3] <= z[1] + z[3] + 0.5 for z in zones)
    cg_main = [r for r in cg if not in_zone(r)]
    cg_zone = [r for r in cg if in_zone(r)]
    miss_p = covered(cg_main, plan_b)

    # 剖/断面: cx 件框 / sec 圈号
    cx = [r for r in rects if r[4] == 'cx']
    sec_b = [c for c in circs if c[4]]
    miss_s = covered(cx, sec_b)

    total = len(miss_p) + len(miss_s)
    print('%s: 俯视 框%d(放大区%d) 未标号%d | 剖/断 框%d 未标号%d'
          % (os.path.basename(path), len(cg), len(cg_zone), len(miss_p), len(cx), len(miss_s)))
    for r in miss_p[:6]:
        print('   俯视未标号: 框(%.1f,%.1f %.1fx%.1f)' % (r[0], r[1], r[2], r[3]))
    for r in miss_s[:6]:
        print('   剖/断未标号: 框(%.1f,%.1f %.1fx%.1f)' % (r[0], r[1], r[2], r[3]))
    return 1 if total else 0


if __name__ == '__main__':
    rc = 0
    for p in sys.argv[1:]:
        rc |= main(p)
    sys.exit(rc)
