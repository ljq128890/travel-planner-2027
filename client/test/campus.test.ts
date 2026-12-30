import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia } from 'pinia';
import type { PlanRequest } from '@trip/contracts';
import { initialForm, readQuery } from '../src/query.js';
import { createPlanStore } from '../src/store.js';
import { createReplay, replayTransport } from '../src/replay.js';
import { dayLabel } from '../src/format.js';
const replay = createReplay();

test('历史回放保留站点、跨年截止时间和整单预算', () => {
  const form = initialForm(replay);
  const q = readQuery(form, replay).query!;
  assert.deepEqual([q.origin.placeId, q.destination.placeId], ['szu', 'zzu']);
  assert.equal(q.departure, '2026-12-31T06:00:00+08:00');
  assert.equal(q.constraints.latestArrival, '2027-01-01T20:00:00+08:00');
  assert.deepEqual(q.preferences, { cost: .45, duration: .45, transfers: .1 });
  assert.equal(q.constraints.maxTotalCostFen, null);
  assert.equal(dayLabel(q.departure, q.constraints.latestArrival!), '次日');
  assert.equal(dayLabel(q.departure, q.departure), '');
  assert.equal(dayLabel(q.departure, '2027-01-02T08:00:00+08:00'), '+2 天');
});

test('回放限制仅对特定线路生效，不能误发不支持的托运行李或日期', () => {
  for (const change of [{ bags: ['1'] }, { bags: Array(10).fill('0') }, { timezone: '-05:00' },
    { departure: '2026-12-30T12:00' }, { originId: 'school' }, { destinationId: 'destination' }]) {
    const form = { ...initialForm(replay), ...change };
    assert.equal(readQuery(form, replay).query, undefined);
    assert.ok(readQuery(form).query);
  }
  assert.ok(readQuery({ ...initialForm(), originId: '虚构站点' }).errors.originId);
});

test('人数控件立即发起新查询，保留其他旅客的行李，回放不超过九人', async () => {
  const queries: PlanRequest[] = [];
  const transport = async (q: PlanRequest) => {
    queries.push(q);
    return { status: 'no_route', routes: [] };
  };
  const store = createPlanStore(transport)(createPinia());
  await store.changeTravelers(1);
  await store.changeTravelers(-1);
  assert.deepEqual(queries.map(q => q.bagsByTraveler), [[1,0,0,0], [1,0,0]]);
  const replayStore = createPlanStore(transport, 1000, replay)(createPinia());
  await replayStore.changeTravelers(-1);
  for (let i = 0; i < 9; i++) await replayStore.changeTravelers(1);
  assert.equal(queries.length, 10);
  assert.equal(queries.at(-1)?.travelers, 9);
  replayStore.reset();
  assert.deepEqual(replayStore.form, initialForm(replay));
});

test('范围仅通过已有查询参数发送，不修改 v1 请求', async t => {
  const q = readQuery(initialForm(replay), replay).query!;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/v1/plans?scope=via');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), q);
    return Response.json({ status: 'partial', routes: [] });
  });
  assert.deepEqual(await replayTransport('via')(q, new AbortController().signal), {status:'partial',routes:[]});
});

test('偏好按钮仅改变 v1 权重，恢复均衡后能还原回放请求', () => {
  const store = createPlanStore(async () => ({}), 1000, replay)(createPinia());
  for (const [key, weights] of [
    ['student', [.6,.3,.1]], ['efficient', [.2,.7,.1]],
    ['simple', [.2,.2,.6]], ['balanced', [.45,.45,.1]],
  ] as const) {
    store.setProfile(key);
    const [cost,duration,transfers] = weights;
    assert.deepEqual(readQuery(store.form, replay).query, {
      ...readQuery(initialForm(replay),replay).query, preferences:{cost,duration,transfers},
    });
  }
});
