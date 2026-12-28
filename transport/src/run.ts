import { readFile } from 'node:fs/promises';
import { createGateway, loadTransport } from './provider.js';

async function run() {
  const [action, file] = process.argv.slice(2);
  if (action === 'offline') {
    const { sample } = await import('../test/supplier.js');
    const { now, at } = await import('../test/corridor.js');
    const { provider, reports } = await sample([]);
    const asOf = new Date(now()).toISOString();
    const services = ['home', 'sz', 'szx'].flatMap(placeId =>
      provider.listLinks({ placeId, asOf, direction: 'outgoing', from: at('00:00'), to: null }).services);
    console.log('离线模拟数据，不代表实时票价与余票', reports);
    console.table(services.map(({ mode, originId, destinationId, fareFen }) =>
      ({ mode, originId, destinationId, fareFen })));
    if (services.length !== 3) throw Error('fixture');
    return;
  }
  const env = process.env;
  const gw = createGateway({
    tripmatchKey: env.TRIPMATCH_API_KEY, amapKey: env.AMAP_WEB_KEY,
    points: Number(env.TRIPMATCH_POINTS ?? 0), mapCalls: Number(env.AMAP_CALLS ?? 0),
  });
  if (action === 'check') {
    console.log('Tripmatch 工具清单', await gw.check());
    return;
  }
  if (action !== 'live' || !file) throw Error('usage');
  const { catalog, requests, travelers } = JSON.parse(await readFile(file, 'utf8'));
  const { reports } = await loadTransport(gw, catalog, requests, { travelers });
  console.log('在线请求摘要', reports, '本进程剩余预算', gw.remaining());
  if (!reports.length || reports.some(r => r.status !== 'ok' || !r.accepted)) process.exitCode = 2;
}
run().catch(err => {
  const code = err instanceof Error ? err.message : '';
  console.error(/^(http_\d{3}|transport|timeout|missing_tripmatch_key|rpc|schema|invalid_limits)$/.test(code)
    ? code : '请检查配置和命令参数。可用命令为 offline、check、live 文件路径');
  process.exitCode = 1;
});
