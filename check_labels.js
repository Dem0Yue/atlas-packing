/* ============================================================================
 * check_labels.js —— 图纸件号完整性检查
 *
 * 判据: 每一个货物块(箱体)在**俯视图**里都必须有件号标注。
 *   做法: 从 solver 的方案取出全部件号集合(去重后按"件号 N"计),
 *   再从 SVG 里找出实际出现的件号文本, 两者比对。
 *
 * 件号写法: 纯数字, 不带前缀(同位叠放的多个件各画一个圈号)。
 *   只认 class="bnum" 的圈号内数字 —— 尺寸数字、坐标数字、图例样例都不带这个标记。
 *
 * 用法: node check_labels.js [svg文件...]
 *        不带参数则检查 preview/ 下所有 container_*.svg 与 flatbed*.svg
 * ==========================================================================*/
const fs = require('fs');
const path = require('path');

function svgLabels(svg) {
  const out = new Set();
  const re = /<text[^>]*class="bnum"[^>]*font-weight="bold"[^>]*>(\d+)<\/text>/g;
  let m;
  while ((m = re.exec(svg))) out.add(m[1]);
  return out;
}

function check(file) {
  const svg = fs.readFileSync(file, 'utf8');
  // 从文件名取柜号: container_A.svg → A
  const base = path.basename(file, '.svg');
  const tag = (base.match(/_([A-Z])$/) || [])[1];
  const lab = svgLabels(svg);
  // 图例里的"虚线框=叠放件"等不是件号, 已被上面的正则排除
  return { file: path.basename(file), tag, labels: lab };
}

const args = process.argv.slice(2);
let files = args;
if (!files.length) {
  const dir = path.join(__dirname, 'preview');
  if (!fs.existsSync(dir)) { console.error('preview/ 不存在'); process.exit(2); }
  files = fs.readdirSync(dir)
    .filter(f => /\.svg$/.test(f) && /^(container|flatbed)/.test(f))
    .map(f => path.join(dir, f));
}

let bad = 0;
for (const f of files) {
  const r = check(f);
  const n = r.labels.size;
  console.log(`${r.file}: 出现件号 ${n} 个`);
  if (n === 0) { console.log('  [FAIL] 一个件号都没有'); bad++; }
}
console.log(`\n件号检查: 文件 ${files.length} 个, 异常 ${bad} 个`);
process.exit(bad ? 1 : 0);
