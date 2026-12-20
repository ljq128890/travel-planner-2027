import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleQuery, exampleResponse, type PlannedRoute } from '@trip/contracts';
import { rankRoutes } from '../src/ranking.js';

const sample = exampleResponse.routes[0];
const costOnly = { cost: 1, duration: 0, transfers: 0 };
const timeOnly = { cost: 0, duration: 1, transfers: 0 };

function route(routeId: string, totalCostFen: number | null, durationMin: number, transfers = 2): PlannedRoute {
  return {
    ...sample, routeId, totalCostFen, durationMin, transfers, warnings: [], quote: undefined,
    perPersonCostFen: totalCostFen === null ? null : Math.round(totalCostFen / exampleQuery.travelers),
  };
}

function ids(routes: readonly PlannedRoute[], preferences = exampleQuery.preferences) {
  return rankRoutes(routes, preferences).map(r => r.routeId);
}

test('先分层，再用各层自己的极差和用户权重排序，输入保持不变', () => {
  const routes = [
    route('high', 1000000, 600, 3), route('slower', 100000, 490),
    sample, route('cheap', 100000, 480),
  ];
  const saved = structuredClone(routes);
  assert.deepEqual(ids(routes), ['cheap', sample.routeId, 'slower', 'high']);
  assert.deepEqual(ids(routes, timeOnly), [sample.routeId, 'cheap', 'slower', 'high']);
  assert.deepEqual(ids(routes, costOnly), ['cheap', sample.routeId, 'slower', 'high']);
  assert.deepEqual(routes, saved);
  assert.deepEqual(ids([]), []);
});

test('同指标同层，风险不计分，极差为零或权重为零时按 ID 决定平分的顺序', () => {
  const routes = [route('z', 124000, 330), route('a', 124000, 331), sample, route('b', 124000, 332)];
  const expected = [sample.routeId, 'z', 'a', 'b'];
  assert.deepEqual(ids(routes, costOnly), expected);
  assert.deepEqual(ids(routes.toReversed(), costOnly), expected);
});

test('同层中间值按极差归一化，价格和时间可以共同优于单项最优', () => {
  const routes = [
    route('cheap', 100000, 400), route('fast', 180000, 200), route('balanced', 120000, 250),
  ];
  assert.deepEqual(ids(routes), ['balanced', 'cheap', 'fast']);
  assert.deepEqual(ids(routes, timeOnly), ['fast', 'balanced', 'cheap']);
});

test('小数权重按十进制比较，科学计数法、极大和极小权重的相对比例有效', () => {
  const routes = [route('b', 100, 100, 2), route('a', 300, 200, 0)];
  for (const [cost, duration, transfers] of [[0.1, 0.2, 0.3], [1e-300, 2e-300, 3e-300], [1, 2, 3]]) {
    assert.deepEqual(ids(routes, { cost, duration, transfers }), ['a', 'b']);
  }
  assert.deepEqual(ids(routes, { cost: 1e308, duration: 1e308, transfers: 1e308 }), ['b', 'a']);
  assert.deepEqual(ids(routes, { cost: 0, duration: 0, transfers: 1 }), ['a', 'b']);
});

test('未知或未完整报价单独分层，免费路线仍按已知价处理', () => {
  const routes = [
    route('slow', null, 80, 0), route('paid', 1, 200), route('free', 0, 200),
    route('fast', null, 55, 1), route('later', null, 60, 1),
    { ...sample, quote: { ...sample.quote!, complete: false } },
  ];
  assert.deepEqual(ids(routes, timeOnly), ['free', 'paid', 'fast', 'slow', 'later', sample.routeId]);
  assert.deepEqual(ids(routes, { cost: 0, duration: 0, transfers: 1 }),
    ['free', 'paid', 'slow', 'fast', 'later', sample.routeId]);
});
