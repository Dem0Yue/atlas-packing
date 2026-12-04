# -*- coding: utf-8 -*-
"""明细栏「首件起点 x/y/z」截断检查: 窄表里坐标列不能被省略号截断。
截断了就等于现场没法定位, 属信息丢失。"""
import re, glob, sys

pat = re.compile(r'(\d+ / \d+(?: / \d+)?)\u2026')
bad = 0
files = []
for pat_dir in ('preview/*.svg', 'preview/stress/*.svg', 'preview/xstress/*.svg'):
    files += glob.glob(pat_dir)
for p in sorted(files):
    s = open(p, encoding='utf-8').read()
    hits = pat.findall(s)
    if hits:
        bad += len(hits)
        print(p, '截断坐标:', hits[:8])
print('文件 %d 个, 截断坐标单元格 %d 个' % (len(files), bad))
sys.exit(1 if bad else 0)
