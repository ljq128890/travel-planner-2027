import assert from 'node:assert/strict';
import test from 'node:test';
import { recommend } from '../src/recommend.js';

function option(id: string, totalCostFen: number | null, durationMs: number, transfers = 1, arrival = 1000000) {
  return { id, totalCostFen, durationMs, transfers, arrival };
}

const price = { cost: 1, duration: 0, transfers: 0 };
const speed = { cost: 0, duration: 1, transfers: 0 };

test('个性化优先减少最差一项的损失，单项偏好命中各自极值，用户权重等比例缩放不影响首选', () => {
  const cheap = option('cheap', 1000, 100);
  const fast = option('fast', 11000, 10);
  const middle = option('middle', 6500, 60);
  const items = [cheap, fast, middle];
  const original = structuredClone(items);
  for (const weight of [1, 0.1, 1e-300, 1e308]) {
    assert.equal(recommend(items, { cost: weight, duration: weight, transfers: 0 })[0], middle);
  }
  assert.equal(recommend(items, price)[0], cheap);
  assert.equal(recommend(items, speed)[0], fast);
  const direct = option('direct', 12000, 100, 0);
  assert.equal(recommend([...items, direct], { cost: 0, duration: 0, transfers: 1 })[0], direct);
  assert.deepEqual(items, original);
});

test('最早抵达可独立于最短耗时，最短耗时按实际秒数区分，缺价不挤掉有报价的极值', () => {
  const early = option('early', 900, 59900, 1, 100000);
  const quick = option('fast', 800, 59800);
  const unknown = option('unknown', null, 35000);
  const free = option('free', 0, 100000);
  const items = [early, quick, free, unknown];
  const result = recommend(items, price);
  assert.equal(result[0], free);
  assert.ok(result.includes(early));
  assert.ok(result.includes(quick));
  assert.ok(result.includes(unknown));
  assert.equal(recommend(items, speed)[0], unknown);
  assert.equal(recommend([early, quick], speed)[0], quick);
  assert.deepEqual(recommend([unknown], price), [unknown]);
  assert.deepEqual(recommend([], price), []);
});

test('五个推荐名额保留两端，折中方案的最坏时间与费用差距等于所有可选组合中的最小值', () => {
  const times = [110, 100, 95, 82, 60, 41, 30, 25, 10];
  const routes = [0, 4, 12, 22, 25, 40, 63, 79, 100].map((cost, i) => option(String(i), cost, times[i]));
  const result = recommend(routes, price);
  assert.equal(result.length, 5);
  assert.ok(result.includes(routes[0]) && result.includes(routes.at(-1)!));
  // 两个指标的跨度均为 100，直接用各预算和耗时阈值下的实际差额比较。
  function gap(subset: typeof routes) {
    return Math.max(...routes.flatMap(r => [
      Math.min(...subset.filter(s => s.totalCostFen! <= r.totalCostFen!).map(s => s.durationMs - r.durationMs)),
      Math.min(...subset.filter(s => s.durationMs <= r.durationMs).map(s => s.totalCostFen! - r.totalCostFen!)),
    ]));
  }
  let optimum = Infinity;
  for (let i = 1; i < 6; i++) for (let j = i + 1; j < 7; j++) for (let k = j + 1; k < 8; k++) {
    optimum = Math.min(optimum, gap([routes[0], routes[i], routes[j], routes[k], routes[8]]));
  }
  assert.equal(gap(result), optimum);
  assert.deepEqual(recommend(routes.toReversed(), price), result);
});
