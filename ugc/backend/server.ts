import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import { exampleSnapshot, parseSnapshot, UgcSnapshotSchema, type UgcSnapshot } from '@trip/contracts';

export async function buildCommunity(readPublished: () => Promise<UgcSnapshot>) {
  const api = Fastify();
  await api.register(swagger, { openapi: { info: { title: '内部投稿快照', version: '1.0.0' } } });
  api.get('/internal/v1/ugc/routes', {
    schema: { response: { 200: UgcSnapshotSchema } },
  }, async () => parseSnapshot(await readPublished()));
  await api.ready();
  return api;
}

// 仅本机开发使用。预览页面通过 Vite 的 /dev/snapshot 代理读取模拟快照。
export async function startCommunity() {
  const { createServer } = await import('vite');
  const api = await buildCommunity(async () => structuredClone(exampleSnapshot));
  const target = await api.listen({ host: '127.0.0.1', port: 4200 });
  try {
    const ui = await createServer({
      root: fileURLToPath(new URL('../frontend/', import.meta.url)),
      base: '/community/',
      server: {
        host: '127.0.0.1', port: 5174, strictPort: true,
        proxy: { '/dev/snapshot': { target, rewrite: () => '/internal/v1/ugc/routes' } },
      },
    });
    await ui.listen();
    console.log('D · 投稿开发预览 http://127.0.0.1:5174/community/');
    return { api, ui };
  } catch (error) {
    await api.close();
    throw error;
  }
}
