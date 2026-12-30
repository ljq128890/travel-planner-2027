import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePlanResponse } from '@trip/contracts';
import { scenarios } from './fixtures.js';

test('UI 验收样例通过共享契约，覆盖跨日、异时区和未知报价', () => {
  const result = parsePlanResponse(scenarios.comparison);
  assert.equal(result.routes.length, 3);
  assert.equal(result.routes[1].arrival.slice(0, 10), '2027-05-02');
  assert.equal(result.routes[1].totalCostFen, 0);
  assert.equal(result.routes[2].totalCostFen, null);
  assert.equal(result.routes[2].durationMin, 120);
});
