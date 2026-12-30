import { readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
async function asset(path) {
  const target = resolve(dist, path.replace(/^\//, ''));
  const within = relative(dist, target);
  if (within.startsWith('..') || isAbsolute(within)) throw new Error('资源路径超出构建目录');
  return readFile(target, 'utf8');
}
let html = await readFile(resolve(dist, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)];
if (scripts.length !== 1) throw new Error('离线预览需要单个入口脚本，请检查构建产物');
const js = await asset(scripts[0][1]);
if (/\b(?:from|import)\s*['"]\.\.?\//.test(js) || /import\s*\(/.test(js)) {
  throw new Error('入口仍有外部模块依赖，不能生成独立预览');
}
html = html.replace(scripts[0][0], () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>');
for (const match of [...html.matchAll(/<link\b[^>]*\bhref="([^"]+\.css)"[^>]*>/g)]) {
  const css = await asset(match[1]);
  html = html.replace(match[0], () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>');
}
html = html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-preview="standalone">');
html = html.replace('<title>跨城出行 · 路线查询与对比</title>', '<title>跨城出行 · 离线界面预览</title>');
const output = resolve(dist, 'offline-preview.html');
await writeFile(output, html, 'utf8');
console.log('已生成无需服务的单文件预览：' + output);
