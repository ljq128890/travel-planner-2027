import { campusStops } from '../src/query.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia } from 'pinia';
import { exampleQuery, exampleResponse, type PlanRequest } from '@trip/contracts';
import { findStops } from '../src/places.js';
import { createReplay } from '../src/replay.js';
import { createPlanStore } from '../src/store.js';
import { requestPlans } from '../src/service.js';

test('本地关键词、简称和间隔匹配只能选中已知地点', () => {
  assert.deepEqual(findStops('', campusStops).map(p => p.placeId), ['szu','zzu']);
  for (const name of ['深大','深圳','深 校区','深圳大学(粤海校区)']) {
    assert.deepEqual(findStops(name).map(p => p.placeId), ['szu']);
  }
  assert.deepEqual(findStops('郑大').map(p => p.placeId), ['zzu']);
  assert.deepEqual(findStops('未收录的地方'), []);
});

test('快捷偏好触发一次请求，清除旧对比，不改变其他条件', async () => {
  const calls: PlanRequest[] = [];
  const store = createPlanStore(async q => { calls.push(q); return exampleResponse; })(createPinia());
  await store.search();
  store.toggleComparison('demo-1');
  await store.choosePreference('efficient');
  assert.deepEqual(store.comparison, []);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], {...exampleQuery, preferences:{cost:.2,duration:.7,transfers:.1}});
  assert.equal(store.phase, 'ready');
  store.form.originId = '';
  await store.choosePreference('simple');
  assert.equal(calls.length, 2);
  assert.equal(store.result, null);
});

test('回放反向线路在发请求前提示，不能复用原路线报价', async () => {
  let count = 0;
  const store = createPlanStore(async () => { count++; return exampleResponse; }, 1000, createReplay())(createPinia());
  await store.search();
  [store.form.originId,store.form.destinationId] = [store.form.destinationId,store.form.originId];
  await store.search();
  assert.equal(store.result,null);
  assert.match(store.errors.originId!,/暂未开放/);
  assert.equal(count,1);
});

test('常规入口仅提交标准 v1 请求，不携带回放参数', async t => {
  t.mock.method(globalThis,'fetch',async (url:string, init:RequestInit)=>{
    assert.equal(url,'/api/v1/plans');
    assert.deepEqual(JSON.parse(String(init.body)),exampleQuery);
    return Response.json(exampleResponse);
  });
  assert.deepEqual(await requestPlans(exampleQuery,new AbortController().signal),exampleResponse);
});
