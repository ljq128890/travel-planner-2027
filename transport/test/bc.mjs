// 在包含 B 开发分支的独立副本中，从 integration 目录运行。仅使用公开包入口。
import assert from 'node:assert/strict';
import { createPlanner, createRulePlanner } from '@trip/planner';
import { parsePlanResponse } from '@trip/contracts';
import { createRailProvider } from '@trip/transport';
import { corridor, now, query, at } from '../transport/test/corridor.ts';

for (const travelers of [3, 2]) {
  const provider = createRailProvider(corridor, { travelers, now });
  const request = { ...query, travelers, bagsByTraveler: Array(travelers).fill(0) };
  for (const [name, plan] of [
    ['v1', createPlanner(provider, { now, timing: provider.timing })],
    ['ReadOutgoing', createRulePlanner(provider.readOutgoing, { now })],
  ]) {
    const result = parsePlanResponse(await plan(request));
    console.log(name, travelers, result.status, result.routes.map(r => [r.arrival, r.totalCostFen]));
    assert.equal(result.status, 'partial');
    assert.ok(result.routes.length);
    if (travelers === 3) {
      for (const r of result.routes) {
        assert.deepEqual(r.segments.map(s => s.destinationId), ['gz', 'cs']);
        assert.equal(Date.parse(r.segments[1].departure), Date.parse(at('07:15')));
        assert.equal(r.totalCostFen, 112950);
        assert.equal(r.perPersonCostFen, 37650);
      }
      const limited = await plan({ ...request, constraints: { ...request.constraints, maxTotalCostFen: 112949 } });
      assert.equal(limited.routes.length, 0);
    } else {
      assert.ok(result.routes.some(r => r.segments.length === 1 && r.totalCostFen === 60000));
    }
  }
}

const uncertain = structuredClone(corridor);
uncertain.offers[3].availableSeats = null;
const reader = createRailProvider(uncertain, { travelers: 3, now });
const pending = parsePlanResponse(await createRulePlanner(reader.readOutgoing, { now })(query));
assert.equal(pending.status, 'partial');
assert.match(pending.reason, /余票待核实/);
console.log(pending.reason);

import { sample, requests, catalog } from '../transport/test/supplier.ts';
import { buildPlanner } from '@trip/planner';

for (const unknown of [false, true]) {
  const jobs = structuredClone(requests);
  if (unknown) delete jobs[1].bags;
  const { provider } = await sample([], jobs);
  const request = { ...query, origin: catalog.stations[0], destination: catalog.stations[4],
    bagsByTraveler: [2, 0, 1], constraints: { ...query.constraints, maxTotalCostFen: null } };
  for (const plan of [createPlanner(provider, { now, timing: provider.timing }),
    createRulePlanner(provider.readOutgoing, { now })]) {
    const app = await buildPlanner(plan);
    try {
      const response = await app.inject({ method: 'POST', url: '/api/v1/plans', payload: request });
      assert.equal(response.statusCode, 200);
      const result = parsePlanResponse(response.json());
      console.log('fixture', unknown, result.status, result.reason, result.routes.map(r => r.totalCostFen));
      assert.equal(result.status, 'partial');
      assert.ok(result.routes.length);
      const [route] = result.routes;
      assert.ok(route.segments.every(s => s.source.startsWith('fixture-')));
      assert.doesNotMatch(result.reason, /余票待核实/);
      assert.deepEqual(route.segments.map(s => s.mode), ['metro', 'flight']);
      assert.equal(route.totalCostFen, unknown ? null : 186400);
      assert.equal(route.quote.complete, !unknown);
    } finally { await app.close(); }
  }
}
