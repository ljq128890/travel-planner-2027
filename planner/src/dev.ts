import { buildPlanner, previewPlanner } from './api.js';
const app = await buildPlanner(previewPlanner());
const url = await app.listen({ host: '127.0.0.1', port: 4100 });
console.log('B · 单独预览，仅响应 contracts/examples.ts 的 exampleQuery', url + '/api/v1/plans');
