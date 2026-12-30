import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia } from 'pinia';
import { exampleQuery, exampleResponse, type PlanRequest, type PlanResponse } from '@trip/contracts';
import { createPlanStore } from '../src/store.js';
import { previewPlans, requestPlans, type PlanTransport } from '../src/service.js';

const makeStore = (transport: PlanTransport, timeout?: number) => createPlanStore(transport, timeout)(createPinia());
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test('示例只支持共享查询，人数或偏好改变不会冒充重新计费成功', async () => {
  const store = makeStore(previewPlans);
  await store.search();
  assert.deepEqual(store.result, exampleResponse);
  store.toggleComparison('demo-1');
  store.form.bags.push('0');
  assert.equal(store.result, null);
  assert.deepEqual(store.comparison, []);
  await store.search();
  assert.equal((store.result as PlanResponse | null)?.status, 'unavailable');
  store.reset(); store.setProfile('efficient');
  await store.search();
  assert.equal((store.result as PlanResponse | null)?.status, 'unavailable');
});

test('新请求包含最新人数、逐人行李、画像权重与预算', async () => {
  let received: PlanRequest | undefined;
  const store = makeStore(async query => { received = query; return exampleResponse; });
  store.form.bags.push('2'); store.form.budget = '1500.01'; store.setProfile('simple');
  await store.search();
  assert.equal(received?.travelers, 4);
  assert.deepEqual(received?.bagsByTraveler, [1, 0, 0, 2]);
  assert.deepEqual(received?.preferences, { cost: .2, duration: .2, transfers: .6 });
  assert.equal(received?.constraints.maxTotalCostFen, 150001);
});

test('后返回的旧请求不能覆盖新结果，修改表单也会中断在途结果', async () => {
  const first = deferred<PlanResponse>(), second = deferred<PlanResponse>();
  let calls = 0;
  const store = makeStore(async () => (++calls === 1 ? first.promise : second.promise));
  const a = store.search();
  store.form.bags.push('0');
  const b = store.search();
  second.resolve({ status: 'no_route', routes: [], reason: 'new result' });
  await b;
  first.resolve(exampleResponse);
  await a;
  assert.equal(store.result?.status, 'no_route');
  assert.equal(store.submittedQuery?.travelers, 4);
  const late = deferred<PlanResponse>();
  const other = makeStore(async () => late.promise);
  const pending = other.search();
  other.form.budget = '200';
  await pending;
  late.resolve(exampleResponse);
  assert.equal(other.result, null);
  assert.equal(other.phase, 'idle');
});

test('无路线、数据不全、服务失败和错误结构分别保留状态', async () => {
  for (const status of ['no_route', 'partial', 'invalid_input', 'unavailable'] as const) {
    const store = makeStore(async () => ({ status, routes: [], reason: 'test' }));
    await store.search();
    assert.equal(store.result?.status, status);
    assert.equal(store.phase, 'ready');
  }
  const malformed = makeStore(async () => ({ status: 'ok', routes: [] }));
  await malformed.search(); assert.equal(malformed.phase, 'error');
  const failed = makeStore(async () => { throw new Error('network'); });
  await failed.search(); assert.equal(failed.phase, 'error');
  const timeout = makeStore(async () => new Promise(() => {}), 5);
  await timeout.search();
  assert.equal(timeout.phase, 'error'); assert.match(timeout.message, /超时/);
});

test('多路线保留服务顺序，比较最多三条并在新查询时清空', async () => {
  const response = structuredClone(exampleResponse);
  response.routes = ['third', 'first', 'second', 'fourth'].map(routeId => ({ ...structuredClone(response.routes[0]), routeId }));
  const store = makeStore(async () => response);
  await store.search();
  for (const route of response.routes) store.toggleComparison(route.routeId);
  assert.deepEqual(store.result?.routes.map(route => route.routeId), ['third', 'first', 'second', 'fourth']);
  assert.deepEqual(store.comparison, ['third', 'first', 'second']);
  await store.search(); assert.deepEqual(store.comparison, []);
});

test('HTTP 400/503 的标准业务响应可被页面消费', async t => {
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  for (const [code, status] of [[400, 'invalid_input'], [503, 'unavailable']] as const) {
    globalThis.fetch = async () => new Response(JSON.stringify({ status, routes: [] }), { status: code });
    assert.equal((await requestPlans(exampleQuery, new AbortController().signal) as PlanResponse).status, status);
  }
  globalThis.fetch = async () => new Response(JSON.stringify(exampleResponse), { status: 500 });
  await assert.rejects(() => requestPlans(exampleQuery, new AbortController().signal));
});
