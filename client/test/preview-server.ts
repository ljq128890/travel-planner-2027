import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import { scenarios } from './fixtures.js';

// 独立测试服务器不接入 B、C、D，也不会改变它们的实现或共享契约。
const server = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  server: { host: '127.0.0.1', port: 5175, strictPort: true },
  plugins: [{
    name: 'client-only-ui-fixtures',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        if (request.url !== '/api/v1/plans') return next();
        request.resume();
        const scenario = new URL(request.headers.referer ?? 'http://127.0.0.1:5175').searchParams.get('case') ?? 'comparison';
        response.setHeader('Content-Type', 'application/json');
        if (scenario === 'failure') { response.statusCode = 500; response.end('{}'); return; }
        const result = scenarios[scenario] ?? scenarios.comparison;
        response.statusCode = result.status === 'unavailable' ? 503 : result.status === 'invalid_input' ? 400 : 200;
        response.end(JSON.stringify(result));
      });
    },
  }],
});
await server.listen();
console.log('仅客户端展示测试 http://127.0.0.1:5175/?live=1&case=comparison');
