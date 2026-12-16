import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { buildPlanner, previewPlanner } from '@trip/planner';
import { createDemoProvider } from '@trip/transport';
import { startCommunity } from '@trip/ugc';

// 开发模式的组装入口。真实数据源和完整搜索算法接入后再配置生产入口。
const planner = await buildPlanner(previewPlanner(createDemoProvider()));
const target = await planner.listen({ host: '127.0.0.1', port: 4100 });
try {
  const { api, ui } = await startCommunity();
  const community = 'http://127.0.0.1:5174';
  try {
    const client = await createServer({
      root: fileURLToPath(new URL('../client/', import.meta.url)),
      server: {
        host: '127.0.0.1', port: 5173, strictPort: true,
        proxy: { '/api/': target, '/community/': community, '/dev/snapshot': community },
      },
    });
    await client.listen();
    console.log('四模块开发预览 · 模拟数据 http://127.0.0.1:5173/?live=1');
  } catch (error) {
    await Promise.all([ui.close(), api.close()]);
    throw error;
  }
} catch (error) {
  await planner.close();
  throw error;
}
