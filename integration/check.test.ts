import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  exampleQuery, exampleResponse, exampleSnapshot, parsePlanRequest,
  parsePlanResponse, parseSnapshot,
} from '@trip/contracts';
import { buildPlanner, previewPlanner } from '@trip/planner';
import { createDemoProvider } from '@trip/transport';
import { buildCommunity } from '@trip/ugc';

test('A / B / C · 独立样例与实际注入的本地报价一致', async t => {
  const api = await buildPlanner(previewPlanner(createDemoProvider()));
  t.after(() => api.close());
  const q = parsePlanRequest(exampleQuery);
  const result = await api.inject({ method: 'POST', url: '/api/v1/plans', payload: q });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(parsePlanResponse(result.json()), exampleResponse);
  assert.deepEqual(await previewPlanner()(q), exampleResponse);
  const invalid = await api.inject({
    method: 'POST', url: '/api/v1/plans', payload: { ...q, travelers: 1 },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().status, 'invalid_input');
  const saved = await readFile(new URL('../docs/planner.openapi.json', import.meta.url),'utf8');
  assert.deepEqual(JSON.parse(saved), JSON.parse(JSON.stringify(api.swagger())), '请运行 pnpm openapi 同步接口文档');
});

test('C / D · 有效快照与有效空快照都可读取', async t => {
  let current = exampleSnapshot;
  const api = await buildCommunity(async () => current);
  t.after(() => api.close());
  for (const snapshot of [exampleSnapshot, { ...exampleSnapshot, version: 19, routes: [] }]) {
    current = snapshot;
    const result = await api.inject({ method: 'GET', url: '/internal/v1/ugc/routes' });
    assert.equal(result.statusCode, 200);
    assert.deepEqual(parseSnapshot(result.json()), snapshot);
  }
  const saved = await readFile(new URL('../docs/ugc.openapi.json', import.meta.url),'utf8');
  assert.deepEqual(JSON.parse(saved), JSON.parse(JSON.stringify(api.swagger())), '请运行 pnpm openapi 同步接口文档');
});
