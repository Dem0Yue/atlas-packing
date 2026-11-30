/* ============================================================================
 * 演示数据 rows_demo.js —— 完全虚构的演示场景: 实验室仪器 + 展陈器材交付
 * 刻意不使用任何真实客户/真实项目的设备名称与参数, 仅用于演示排载与出图
 * 同时供浏览器端 (window.DEMO_ROWS) 与 Node 测试 (require) 使用
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DEMO_ROWS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  return [
    { name: '高光谱成像仪', spec: 'HSI-210', packType: '木箱', mode: 'packed',
      l: 1200, w: 800, h: 900, qty: 3, unitGross: 220, unitNet: 205, perBox: '' },
    { name: '便携式拉曼光谱仪', spec: 'RAM-08', packType: '纸箱', mode: 'packed',
      l: 600, w: 450, h: 350, qty: 6, unitGross: 35, unitNet: 30, perBox: '' },
    { name: '高低温环境试验箱', spec: 'CL-1500', packType: '木箱', mode: 'packed',
      l: 1500, w: 900, h: 1600, qty: 5, unitGross: 480, unitNet: 455, perBox: '' },
    { name: '真空干燥箱', spec: 'VD-110', packType: '铁托', mode: 'packed',
      l: 1100, w: 700, h: 800, qty: 6, unitGross: 150, unitNet: 138, perBox: '' },
    { name: '恒温水浴槽', spec: 'WB-120', packType: '铁托', mode: 'packed',
      l: 1200, w: 600, h: 700, qty: 6, unitGross: 130, unitNet: 120, perBox: '' },
    { name: '台式离心机', spec: 'CF-70', packType: '纸箱', mode: 'packed',
      l: 700, w: 550, h: 500, qty: 6, unitGross: 60, unitNet: 54, perBox: '' },
    { name: '实验室纯水机', spec: 'PW-55', packType: '纸箱', mode: 'packed',
      l: 550, w: 450, h: 750, qty: 8, unitGross: 45, unitNet: 40, perBox: '' },
    { name: '移液器套件', spec: 'PIP-SET', packType: '纸箱', mode: 'packed',
      l: 400, w: 300, h: 250, qty: 18, unitGross: 12, unitNet: 10, perBox: '' },
    { name: '玻璃器皿运输箱', spec: 'GL-100', packType: '木箱', mode: 'packed',
      l: 1000, w: 700, h: 800, qty: 5, unitGross: 90, unitNet: 84, perBox: '' },
    { name: '展示货架组件', spec: 'RK-180', packType: '铁架', mode: 'packed',
      l: 1800, w: 600, h: 2000, qty: 5, unitGross: 180, unitNet: 165, perBox: '' },
    { name: '折叠展台', spec: 'TB-120', packType: '纸箱', mode: 'packed',
      l: 1200, w: 600, h: 800, qty: 9, unitGross: 45, unitNet: 40, perBox: '' },
    { name: '亚克力灯箱面板', spec: 'AC-100', packType: '纸箱', mode: 'packed',
      l: 1000, w: 1000, h: 300, qty: 6, unitGross: 35, unitNet: 30, perBox: '' },
    { name: 'LED 模组箱', spec: 'LED-50', packType: '纸箱', mode: 'packed',
      l: 500, w: 500, h: 400, qty: 12, unitGross: 30, unitNet: 27, perBox: '' },
    { name: '折叠椅', spec: 'CH-90', packType: '纸箱', mode: 'packed',
      l: 900, w: 450, h: 900, qty: 15, unitGross: 12, unitNet: 10, perBox: '' },
    { name: '紧固件散装包', spec: 'FB-M8', packType: '散货', mode: 'loose',
      l: 120, w: 80, h: 10, qty: 450, unitGross: 0.2, unitNet: 0.18, perBox: 60 },
    { name: '电缆卷盘', spec: 'DR-80', packType: '铁托', mode: 'packed',
      l: 800, w: 800, h: 700, qty: 5, unitGross: 90, unitNet: 84, perBox: '' },
    { name: '摄影三脚架', spec: 'TP-120', packType: '纸箱', mode: 'packed',
      l: 1200, w: 300, h: 300, qty: 6, unitGross: 18, unitNet: 15, perBox: '' },
    { name: 'EPE 缓冲材料', spec: 'EPE-100', packType: '散货', mode: 'loose',
      l: 1000, w: 600, h: 200, qty: 18, unitGross: 8, unitNet: 7, perBox: 6 }
  ];
});
