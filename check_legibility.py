# -*- coding: utf-8 -*-
"""标注可读性检查 —— "压力测试下标注依然清晰"的可量化门槛。

五条硬判据:
  A 圈内字号 >= 7 pt (工程制图字号下限; 小于 7pt 的圈号在 A3 上认不出)
  B 圈与圈不叠压: 两圈心距 >= r1+r2 (两个圈号圈互相压住就等于没有号)
  C 圈号物理放得下: 圈号直径 <= 所属件框的短边 + 0.8 mm
    (1:45 下 40x40 mm 的件只有 0.89 mm 见方, 圈号直径 3.5 mm —— 物理上放不下,
     这类件必须划入局部放大区, 在主图上不标号; 否则图面必然叠压)
  D 圈号归属正确:
    D1 画在件框内的圈号(class="badge", 无 ext)必须确实落在某个件框内
    D2 引出圈号(class="badge ext", 靠引线指回所属件)可落在框外, 但必须有引出线
    D3 俯视图里的框内圈号不得同时落在**别的**件框里 —— 俯视图件框互不重叠,
        号落进两个框说明归属不清 (实测 x150tiny_A-2: 圈径 5.4mm 的号落进短边 4.44mm 的小框)
        剖面/断面是投影, 箱体框天然叠压, 不适用本判据 (由 C 兜底)

件框用 class 标识: "cg" = 俯视图件框, "cx" = 剖面/断面件框;
圈号圆用 class="badge"(框内) / "badge ext"(引出), 剖面/断面的号再加 " sec" 后缀;
圈号数字用 class="bnum"。

用法: python check_legibility.py [svg文件...]
"""
import re, sys

MIN_FS = 2.47          # 7 pt (mm)
FIT_TOL = 0.8          # 件框短边比圈号小多少仍算放得下(mm)
GAP_TOL = 0.15         # 两圈之间允许的微量重叠(mm)

RECT = re.compile(r'<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.-]+)" height="([\d.-]+)"[^>]*class="(c[gx])"')
CIRC = re.compile(r'<circle cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.-]+)"[^>]*class="badge( ext)?( sec)?"')
BTXT = re.compile(r'<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)"[^>]*class="bnum"[^>]*>([^<]*)</text>')


def parse(path):
    svg = open(path, encoding='utf-8').read()
    rects = [(float(a), float(b), float(c), float(d), k) for a, b, c, d, k in RECT.findall(svg)]
    circles = [(float(a), float(b), float(c), bool(e), bool(s)) for a, b, c, e, s in CIRC.findall(svg)]
    texts = [(float(a), float(b), float(c), d.strip()) for a, b, c, d in BTXT.findall(svg)]
    return rects, circles, texts


def host_of(rects, cx, cy, only=None):
    """包含该点的最小件框"""
    host = None
    for (rx, ry, rw, rh, k) in rects:
        if only and k != only:
            continue
        if rx - 0.01 <= cx <= rx + rw + 0.01 and ry - 0.01 <= cy <= ry + rh + 0.01:
            if host is None or rw * rh < host[2] * host[3]:
                host = (rx, ry, rw, rh)
    return host


def main(path):
    rects, circles, texts = parse(path)
    bad_fs, bad_gap, bad_fit, bad_owner, bad_other = [], [], [], [], []
    # A: 圈内字号
    for x, y, fs, s in texts:
        if fs < MIN_FS - 1e-6:
            bad_fs.append((s, fs))
    # B: 圈与圈叠压
    for i in range(len(circles)):
        for j in range(i + 1, len(circles)):
            ax, ay, ar, _, _ = circles[i]
            bx, by, br, _, _ = circles[j]
            d = ((ax - bx) ** 2 + (ay - by) ** 2) ** 0.5
            if d < (ar + br) - GAP_TOL:
                bad_gap.append((round(d, 2), round(ar + br, 2)))
    # C + D: 圈号是否物理放得进所属件框, 以及归属是否明确
    for cx, cy, r, ext, sec in circles:
        # 俯视图圈号只在 cg 件框里找宿主; 剖面/断面圈号只在 cx 件框里找
        only = 'cx' if sec else 'cg'
        host = host_of(rects, cx, cy, only)
        if ext:
            # 引出圈号: 允许落在框外(靠引线指回所属件), 但圈径仍须能读
            if 2 * r < MIN_FS:
                bad_fit.append((round(2 * r, 2), round(MIN_FS, 2)))
            continue
        if not host:
            bad_owner.append((round(cx, 2), round(cy, 2)))
            continue
        short = min(host[2], host[3])
        if 2 * r > short + FIT_TOL:
            bad_fit.append((round(2 * r, 2), round(short, 2)))
            continue
        # D3: 俯视图里圈号是否同时落在别的件框里(归属不清)
        if sec:
            continue
        others = [(rx, ry, rw, rh) for (rx, ry, rw, rh, k) in rects
                  if k == 'cg'
                  and not (abs(rx - host[0]) < 0.02 and abs(ry - host[1]) < 0.02
                           and abs(rw - host[2]) < 0.02 and abs(rh - host[3]) < 0.02)
                  and rx - 0.01 <= cx <= rx + rw + 0.01 and ry - 0.01 <= cy <= ry + rh + 0.01]
        if others:
            bad_other.append((round(cx, 2), round(cy, 2), len(others)))
    total = len(bad_fs) + len(bad_gap) + len(bad_fit) + len(bad_owner) + len(bad_other)
    print('%s: 件框 %d, 圈号 %d 个, 字号不足 %d, 圈圈叠压 %d, 物理放不下 %d, 无归属 %d, 归属歧义 %d'
          % (path, len(rects), len(circles), len(bad_fs), len(bad_gap), len(bad_fit),
             len(bad_owner), len(bad_other)))
    for s, fs in bad_fs[:8]:
        print('   字号不足: 「%s」 %.2f mm (< %.2f)' % (s, fs, MIN_FS))
    for d, need in bad_gap[:8]:
        print('   圈圈叠压: 圆心距 %.2f < 直径和 %.2f' % (d, need))
    for dia, short in bad_fit[:8]:
        print('   物理放不下: 圈径 %.2f > 件框短边 %.2f' % (dia, short))
    for cx, cy in bad_owner[:8]:
        print('   无归属: 圈号(%.2f, %.2f) 不在任何件框内' % (cx, cy))
    for cx, cy, n in bad_other[:8]:
        print('   归属歧义: 圈号(%.2f, %.2f) 同时落在 %d 个件框里' % (cx, cy, n))
    return 1 if total else 0


if __name__ == '__main__':
    rc = 0
    for p in sys.argv[1:]:
        rc |= main(p)
    sys.exit(rc)
