# -*- coding: utf-8 -*-
"""校验线上 GitHub Pages 上的文件内容与本地是否逐字节一致。

用法: python verify_online.py [文件1 文件2 ...]
不带参数则校验默认清单。
带 ?v=<时间戳> 绕开 Pages 的 CDN 缓存。
"""
import hashlib, os, sys, time, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
BASE = "https://dem0yue.github.io/atlas-packing/"

DEFAULT = ["solver.js", "draw.js", "ui.js", "pdf.js", "index.html",
           "使用说明.md", "Atlas_单文件.html",
           "rows_xstress.js", "make_xstress.js", "shot_ui.py",
           "test_labels.js", "check_limit.js", "check_labels.js", "make_preview.js",
           "test_coverage.js", "check_coverage.py"]


def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def fetch(name, tries=4):
    last = None
    for i in range(tries):
        url = BASE + urllib.parse.quote(name) + "?v=" + str(int(time.time() * 1000))
        try:
            req = urllib.request.Request(url, headers={
                "Cache-Control": "no-cache", "Pragma": "no-cache",
                "User-Agent": "atlas-verify"})
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read()
        except Exception as e:
            last = e
            time.sleep(4 + i * 4)
    raise last


if __name__ == "__main__":
    import urllib.parse
    files = sys.argv[1:] or DEFAULT
    bad = []
    for n in files:
        p = os.path.join(ROOT, n)
        if not os.path.exists(p):
            print(f"{n}: 本地缺失 !!")
            bad.append(n)
            continue
        local = open(p, "rb").read()
        try:
            remote = fetch(n)
        except Exception as e:
            print(f"{n}: 线上拉取失败 ({e})")
            bad.append(n)
            continue
        ok = sha256_bytes(local) == sha256_bytes(remote)
        print(f"{n}: {'一致' if ok else '不一致 !!'}  本地 {len(local)} B / 线上 {len(remote)} B")
        if not ok:
            bad.append(n)
    print(f"\n线上校验: 文件 {len(files)} 个, 不一致 {len(bad)} 个 {bad}")
    sys.exit(1 if bad else 0)