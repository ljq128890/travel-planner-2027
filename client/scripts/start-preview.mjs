import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { exampleQuery, parsePlanResponse } from '../../contracts/index.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const url = 'http://127.0.0.1:5173/?live=1';
const open = !process.argv.includes('--no-open');
async function ready() {
  try {
    const page = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!page.ok || !(await page.text()).includes('data-client="place-search"')) return false;
    const result = await fetch('http://127.0.0.1:5173/api/v1/plans', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(exampleQuery),
      signal: AbortSignal.timeout(1500),
    });
    return result.ok && parsePlanResponse(await result.json()).routes.length > 0;
  } catch { return false; }
}
function openBrowser() {
  if (!open) return;
  const command = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const browser = spawn(command[0], command[1], { detached: true, stdio: 'ignore', windowsHide: true });
  browser.on('error', () => console.log('请手动在浏览器打开：' + url));
  browser.unref();
}
async function ensurePortFree(port) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new Error('端口 ' + port + ' 已被占用。请先关闭之前的开发服务；启动器不会终止其他程序。')));
    probe.listen(port, '127.0.0.1', () => probe.close(resolve));
  });
}
try {
  if (await ready()) {
    console.log('预览已经运行：' + url);
    openBrowser();
  } else {
    for (const port of [5173, 4100, 5174, 4200]) await ensurePortFree(port);
    const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), 'integration/main.ts'], {
      cwd: root, stdio: 'inherit', windowsHide: true,
    });
    let exited = false;
    child.once('exit', code => { exited = true; process.exitCode = code ?? 1; });
    child.once('error', error => { exited = true; console.error(error.message); process.exitCode = 1; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { child.kill(signal); });
    let available = false;
    for (let attempt = 0; attempt < 40 && !exited; attempt++) {
      if (await ready()) { available = true; break; }
      await delay(500);
    }
    if (!available) {
      child.kill();
      throw new Error('预览未能启动，请查看窗口中的错误信息。');
    }
    console.log('\n预览已就绪：' + url + '\n请保留此窗口；关闭窗口或按 Ctrl+C 将停止服务。\n');
    openBrowser();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
