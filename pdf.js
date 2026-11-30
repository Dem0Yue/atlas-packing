/* ============================================================================
 * pdf.js —— 纯前端 PDF 生成 (无第三方库, 不联网)
 *  · 把 SVG 图纸栅格化为高分辨率位图, 按 PDF 原生多页结构打包
 *  · 支持一页一种纸张尺寸 (A3 横向图纸 + A4 纵向明细表 混排)
 *  · 依赖浏览器 Canvas, 仅在浏览器环境可用
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AtlasPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PT_PER_MM = 72 / 25.4;          // 1mm = 2.83465 pt

  /* ------------------------------ SVG → JPEG ------------------------------ */
  /** 把 SVG 字符串渲染到 canvas, 输出 JPEG 的 Uint8Array 与像素尺寸 */
  function rasterize(svgText, pxW, pxH) {
    return new Promise((resolve, reject) => {
      const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
      const el = doc.documentElement;
      if (!el || el.nodeName === 'parsererror') { reject(new Error('SVG 解析失败')); return; }
      // 明确指定像素尺寸, 避免浏览器按 mm 固有尺寸换算出错
      el.setAttribute('width', String(pxW));
      el.setAttribute('height', String(pxH));
      const str = new XMLSerializer().serializeToString(el);
      const blob = new Blob([str], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = pxW; cv.height = pxH;
          const ctx = cv.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, pxW, pxH);
          ctx.drawImage(img, 0, 0, pxW, pxH);
          URL.revokeObjectURL(url);
          const durl = cv.toDataURL('image/jpeg', 0.92);
          const bin = atob(durl.split(',')[1]);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          resolve({ jpeg: out, w: pxW, h: pxH });
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('SVG 渲染失败')); };
      img.src = url;
    });
  }

  /* ------------------------------ 字节流拼装 ------------------------------ */
  function Builder() {
    this.chunks = [];
    this.len = 0;
  }
  Builder.prototype.push = function (data) {
    const b = (typeof data === 'string') ? new TextEncoder().encode(data) : data;
    this.chunks.push(b);
    this.len += b.length;
    return this;
  };
  Builder.prototype.toUint8 = function () {
    const out = new Uint8Array(this.len);
    let p = 0;
    for (const c of this.chunks) { out.set(c, p); p += c.length; }
    return out;
  };

  /**
   * 生成 PDF
   * pages: [{jpeg:Uint8Array, wPx, hPx, wMm, hMm}]
   */
  function buildPdf(pages) {
    const b = new Builder();
    const offsets = [0];                 // obj 0 为 xref 自由项
    b.push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    function obj(idx, body) {
      offsets[idx] = b.len;
      b.push(`${idx} 0 obj\n${body}\nendobj\n`);
    }
    const n = pages.length;
    const firstPageObj = 3;             // 1=catalog 2=pages, 之后每页 3 个对象
    const kids = [];
    for (let i = 0; i < n; i++) kids.push(`${firstPageObj + i * 3} 0 R`);

    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>`);

    for (let i = 0; i < n; i++) {
      const p = pages[i];
      const pageId = firstPageObj + i * 3;
      const contId = pageId + 1;
      const imgId = pageId + 2;
      const W = (p.pageWmm * PT_PER_MM).toFixed(2);
      const H = (p.pageHmm * PT_PER_MM).toFixed(2);
      obj(pageId,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] ` +
        `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contId} 0 R >>`);

      // 图片在页面内的摆放: place 坐标原点在左上, PDF 原点在左下
      const pl = p.place || { x: 0, y: 0, w: p.pageWmm, h: p.pageHmm };
      const iw = (pl.w * PT_PER_MM).toFixed(2);
      const ih = (pl.h * PT_PER_MM).toFixed(2);
      const ix = (pl.x * PT_PER_MM).toFixed(2);
      const iy = ((p.pageHmm - pl.y - pl.h) * PT_PER_MM).toFixed(2);
      const cs = `q ${iw} 0 0 ${ih} ${ix} ${iy} cm /Im0 Do Q`;
      offsets[contId] = b.len;
      b.push(`${contId} 0 obj\n<< /Length ${cs.length} >>\nstream\n${cs}\nendstream\nendobj\n`);

      offsets[imgId] = b.len;
      b.push(`${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.wPx} /Height ${p.hPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      b.push(p.jpeg);
      b.push('\nendstream\nendobj\n');
    }

    const xrefPos = b.len;
    const total = firstPageObj + n * 3;
    let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) {
      xref += String(offsets[i] || 0).padStart(10, '0') + ' 00000 n \n';
    }
    xref += `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    b.push(xref);
    return b.toUint8();
  }

  /**
   * 导出 PDF 文件
   * pages: [{
   *   svg,                 // SVG 字符串
   *   svgWmm, svgHmm,      // SVG 自身尺寸
   *   pageWmm, pageHmm,    // 该 PDF 页的纸张尺寸
   *   place: {x,y,w,h}     // SVG 在页内的摆放位置 (mm), 相对页面左上角
   *   dpi
   * }]
   */
  async function exportPdf(pages, filename) {
    if (!pages.length) throw new Error('没有可导出的页面');
    const rendered = [];
    for (const p of pages) {
      const dpi = p.dpi || 200;
      const place = p.place || { x: 0, y: 0, w: p.pageWmm, h: p.pageHmm };
      // 按摆放后的实际尺寸栅格化, 保证文字清晰
      const pxW = Math.max(1, Math.round(place.w / 25.4 * dpi));
      const pxH = Math.max(1, Math.round(place.h / 25.4 * dpi));
      const r = await rasterize(p.svg, pxW, pxH);
      rendered.push({ jpeg: r.jpeg, wPx: r.w, hPx: r.h, pageWmm: p.pageWmm, pageHmm: p.pageHmm, place });
    }
    const bytes = buildPdf(rendered);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
    return { pages: rendered.length, bytes: bytes.length };
  }

  return { exportPdf, buildPdf, rasterize };
});
