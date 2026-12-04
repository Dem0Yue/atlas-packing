# -*- coding: utf-8 -*-
"""图框越界检查: 用真实字体(微软雅黑)度量 SVG 文字宽度, 报告越出图框内边界的文字。
宽度不再靠"中文 1em / 西文 0.55em"的粗估, 而是用字体真实步进宽度 —— 
粗估在混排时会低估约 3~30%, 导致说明栏长句压到图框线上。"""
import re, sys
from PIL import ImageFont

FONT_FILE = r'C:\Windows\Fonts\msyh.ttc'
_REF = 200.0                       # 以 200px 度量再按 em 归一, 减小取整误差
_FONT = None

def font():
    global _FONT
    if _FONT is None:
        _FONT = ImageFont.truetype(FONT_FILE, int(_REF))
    return _FONT

def em_width(s):
    """返回文本长度(em)"""
    return font().getlength(s) / _REF

FRAME = (25.0, 410.0, 10.0, 287.0)   # 图框内边界 mm: left, right, top(svg), bottom(svg)
TOL = 0.40                               # 距图框线小于此值即算"压框"

def hits_frame(x0, x1, y0, y1):
    """文字是否压在图框线上: 跨过框线, 或紧贴框线(TOL 内)。
    完全落在图框外的分区代号(A/B/C/D、1..7)不报错 —— 那是装订边内的分区标识, 合规。"""
    if x1 <= FRAME[0] or x0 >= FRAME[1] or y1 <= FRAME[2] or y0 >= FRAME[3]:
        return None                                  # 整块在图框之外: 边距标识, 放行
    for X in (FRAME[0], FRAME[1]):
        if x0 <= X <= x1:
            return 'x'
        if 0 < X - x1 < TOL or 0 < x0 - X < TOL:
            return 'x'
    for Y in (FRAME[2], FRAME[3]):
        if y0 <= Y <= y1:
            return 'y'
        if 0 < Y - y1 < TOL or 0 < y0 - Y < TOL:
            return 'y'
    return None

def parse(path):
    svg = open(path, encoding='utf-8').read()
    items = []
    for m in re.finditer(r'<text\s([^>]*)>(.*?)</text>', svg, re.S):
        attrs, body = m.group(1), m.group(2)
        def g(k, d=None):
            mm = re.search(k + r'="([^"]*)"', attrs)
            return mm.group(1) if mm else d
        anchor = g('text-anchor', 'start')
        base = g('dominant-baseline', 'alphabetic')
        fs = float(g('font-size', '3'))
        rot = re.search(r'rotate\((-?[\d.]+)', attrs)
        rot = float(rot.group(1)) if rot else 0.0
        # 多行: <tspan x= y=> 逐行; 单行: 直接取文本
        lines = []
        tsp = list(re.finditer(r'<tspan\s([^>]*)>(.*?)</tspan>', body, re.S))
        if tsp:
            for t in tsp:
                ta = t.group(1)
                ty = re.search(r'y="([^"]*)"', ta)
                tx = re.search(r'x="([^"]*)"', ta)
                lines.append((float(tx.group(1)) if tx else float(g('x', '0')),
                              float(ty.group(1)) if ty else 0.0,
                              re.sub(r'<[^>]+>', '', t.group(2))))
        else:
            lines.append((float(g('x', '0')), float(g('y', '0')), re.sub(r'<[^>]+>', '', body)))
        for x, y, s in lines:
            if s.strip() == '':
                continue
            items.append(dict(x=x, y=y, fs=fs, anchor=anchor, base=base, rot=rot, s=s))
    return items

def bbox(t):
    w = em_width(t['s']) * t['fs']
    h = t['fs'] * 0.80
    x, y = t['x'], t['y']
    if abs(t['rot'] + 90) < 1:
        if t['anchor'] == 'end':
            y0, y1 = y, y + w
        elif t['anchor'] == 'middle':
            y0, y1 = y - w / 2, y + w / 2
        else:
            y0, y1 = y - w, y
        x0 = x - h if t['base'] != 'central' else x - h / 2
        x1 = x if t['base'] != 'central' else x + h / 2
    else:
        if t['anchor'] == 'middle':
            x0, x1 = x - w / 2, x + w / 2
        elif t['anchor'] == 'end':
            x0, x1 = x - w, x
        else:
            x0, x1 = x, x + w
        if t['base'] == 'central':
            y0, y1 = y - h / 2, y + h / 2
        elif t['base'] == 'text-before-edge':
            y0, y1 = y, y + h
        else:
            y0, y1 = y - h, y
    return (x0, x1, y0, y1)

def main(path):
    items = parse(path)
    bad = []
    for t in items:
        x0, x1, y0, y1 = bbox(t)
        if hits_frame(x0, x1, y0, y1):
            bad.append((t['s'], round(x0, 1), round(x1, 1), round(y0, 1), round(y1, 1)))
    print(f'{path}: 文字 {len(items)} 个, 压框 {len(bad)} 个')
    for s, x0, x1, y0, y1 in bad[:25]:
        print(f'   越框: 「{s[:46]}」 x[{x0},{x1}] y[{y0},{y1}]')
    return 1 if bad else 0

if __name__ == '__main__':
    rc = 0
    for p in sys.argv[1:]:
        rc |= main(p)
    sys.exit(rc)
