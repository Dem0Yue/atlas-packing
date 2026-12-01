# -*- coding: utf-8 -*-
"""圈号越界检查: 每个圈号必须落在某个视图轮廓内, 不得跑到图框外或压到别的区域。

判据: 直接读图纸自身的轮廓矩形(线宽 1.1 的容器轮廓: 俯视图 / 纵剖面 / 两个横断面),
圈号的外接框必须完整落在其中一个轮廓内; 图例条内的样例圈号按图例矩形判定。
明细表区 / 说明栏 / 标题栏 不允许出现圈号。

用法: python check_badge_bounds.py [svg文件...]
"""
import re, sys, glob, os

ROOT = os.path.dirname(os.path.abspath(__file__))


def attrs(s):
    def g(k, d=None):
        m = re.search(k + r'="([^"]*)"', s)
        return m.group(1) if m else d
    return g


def parse(svg):
    """返回 (圈号列表, 轮廓矩形列表, 图例矩形列表)"""
    badges = []
    for m in re.finditer(r'<circle\s([^>]*class="badge"[^>]*)>', svg):
        g = attrs(m.group(1))
        badges.append((float(g('cx', 0)), float(g('cy', 0)), float(g('r', 0))))

    frames = []      # 视图轮廓 (线宽 1.1)
    legends = []     # 图例矩形
    for m in re.finditer(r'<rect\s([^>]*)/>', svg):
        a = m.group(1)
        g = attrs(a)
        try:
            x, y = float(g('x', 0)), float(g('y', 0))
            w, h = float(g('width', 0)), float(g('height', 0))
        except ValueError:
            continue
        if 'stroke-width="1.1"' in a:
            frames.append((x, y, x + w, y + h))
        elif 'stroke-width="0.7"' in a and w > 40 and h > 40:
            legends.append((x, y, x + w, y + h))
    return badges, frames, legends


def inside(b, r, pad=0.0):
    """b=(cx,cy,r) 是否完整落在矩形 r 内"""
    cx, cy, rad = b
    x0, y0, x1, y1 = r
    return (cx - rad >= x0 - pad and cx + rad <= x1 + pad and
            cy - rad >= y0 - pad and cy + rad <= y1 + pad)


def check(path):
    svg = open(path, encoding='utf-8').read()
    badges, frames, legends = parse(svg)
    bad = []
    for b in badges:
        if any(inside(b, r) for r in frames):
            continue
        if any(inside(b, r) for r in legends):
            continue
        bad.append((round(b[0], 1), round(b[1], 1), b[2]))
    return len(badges), bad, len(frames)


files = sys.argv[1:]
if not files:
    files = sorted(glob.glob(os.path.join(ROOT, 'preview', '*.svg'))) + \
            sorted(glob.glob(os.path.join(ROOT, 'preview', 'stress', '*.svg')))

total_bad = 0
for f in files:
    n, bad, nf = check(f)
    name = os.path.basename(f)
    if bad:
        total_bad += len(bad)
        print(f'{name}: 圈号 {n} 个, 越界 {len(bad)} 个 -> {bad[:6]}')
    else:
        print(f'{name}: 圈号 {n} 个, 越界 0 个 (轮廓 {nf} 个)')
print(f'\n圈号越界检查: 文件 {len(files)} 个, 越界合计 {total_bad} 个')
sys.exit(1 if total_bad else 0)
