# -*- coding: utf-8 -*-
"""图纸文字压字检查: 解析 SVG 的 <text>, 估算包围盒, 报告互相重叠的文字对。
须正确处理: 旋转文字(transform=rotate)、基线(dominant-baseline)、白描边(halo)。"""
import re, sys, unicodedata

def wide(ch):
    return unicodedata.east_asian_width(ch) in ('W', 'F')

def text_w(s, size_mm):
    """估算文本长度 (mm): 中日韩按 1em, 其余按 0.55em"""
    em = 0.0
    for ch in s:
        em += 1.0 if wide(ch) else 0.55
    return em * size_mm

def parse(path):
    svg = open(path, encoding='utf-8').read()
    out = []
    for m in re.finditer(r'<text\s([^>]*)>(.*?)</text>', svg, re.S):
        attrs, body = m.group(1), m.group(2)
        def g(k, d=None):
            mm = re.search(k + r'="([^"]*)"', attrs)
            return mm.group(1) if mm else d
        # 圈号内部的数字: 实际占位由外圈圆决定(数字被圆包住), 单独算会重复且偏小
        if re.search(r'class="bnum"', attrs):
            continue
        rot = re.search(r'rotate\((-?[\d.]+)', attrs)
        out.append(dict(
            x=float(g('x', '0')), y=float(g('y', '0')), fs=float(g('font-size', '3')),
            anchor=g('text-anchor', 'start'), base=g('dominant-baseline', 'alphabetic'),
            halo=float(g('stroke-width', '0') or 0),
            rot=float(rot.group(1)) if rot else 0.0,
            s=re.sub(r'<[^>]+>', '', body)))
    # 圈号外圈: 按圆的外接框参与压字判定(白底圆会把底下的字盖住)
    for m in re.finditer(r'<circle\s([^>]*class="badge"[^>]*)>', svg):
        attrs = m.group(1)
        def gc(k, d=None):
            mm = re.search(k + r'="([^"]*)"', attrs)
            return mm.group(1) if mm else d
        r = float(gc('r', '0'))
        out.append(dict(
            x=float(gc('cx', '0')), y=float(gc('cy', '0')), fs=0.0,
            anchor='middle', base='central', halo=0.0, rot=0.0,
            circle=r, s='(圈号)'))
    return out


def box(t):
    if t.get('circle'):
        r = t['circle']
        return (t['x'] - r, t['x'] + r, t['y'] - r, t['y'] + r, t['s'])
    w = text_w(t['s'], t['fs'])          # 文本长度
    h = t['fs'] * 0.72                   # 字高
    m = t['halo'] / 2                         # 白描边光晕宽度(两侧各算一次, 已含自身与对方)
    if abs(t['rot'] + 90) < 1:           # 旋转 -90°: 长度方向变成 +y, 字高方向变成 x
        if t['anchor'] == 'end':         # 文本从锚点向上排
            y0, y1 = t['y'], t['y'] + w
        elif t['anchor'] == 'middle':
            y0, y1 = t['y'] - w / 2, t['y'] + w / 2
        else:
            y0, y1 = t['y'] - w, t['y']
        if t['base'] == 'central':
            x0, x1 = t['x'] - h / 2, t['x'] + h / 2
        else:                             # 基线在字底, 字身在基线上方 -> 旋转后落在左侧
            x0, x1 = t['x'] - h, t['x']
    else:
        if t['anchor'] == 'middle':
            x0, x1 = t['x'] - w / 2, t['x'] + w / 2
        elif t['anchor'] == 'end':
            x0, x1 = t['x'] - w, t['x']
        else:
            x0, x1 = t['x'], t['x'] + w
        if t['base'] == 'central':
            y0, y1 = t['y'] - h / 2, t['y'] + h / 2
        elif t['base'] == 'text-before-edge':   # 字身在基线下方
            y0, y1 = t['y'], t['y'] + h
        else:                                   # alphabetic: 字身在基线上方
            y0, y1 = t['y'] - h, t['y']
    return (x0 - m, x1 + m, y0 - m, y1 + m, t['s'])

def main(path):
    items = parse(path)
    bs = [box(t) for t in items]
    bad = []
    for i in range(len(bs)):
        for j in range(i + 1, len(bs)):
            a, b = bs[i], bs[j]
            if a[1] > b[0] and b[1] > a[0] and a[3] > b[2] and b[3] > a[2]:
                bad.append((a[4], b[4], round(min(a[0], b[0]), 1), round(min(a[2], b[2]), 1)))
    print(f'{path}: 文字 {len(items)} 个, 重叠 {len(bad)} 对')
    for s1, s2, x, y in bad[:40]:
        print(f'   重叠: 「{s1}」 x 「{s2}」  @({x}, {y})')
    return 1 if bad else 0

if __name__ == '__main__':
    rc = 0
    for p in sys.argv[1:]:
        rc |= main(p)
    sys.exit(rc)
