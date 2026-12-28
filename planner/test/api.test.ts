import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleQuery } from '@trip/contracts';
import { buildPlanner } from '../src/api.js';

test('HTTP 校验拒绝错误参数，内部异常不向调用方泄露', async t => {
  const api = await buildPlanner(async () => { throw new Error('PRIVATE'); });
  t.after(() => api.close());
  const post = (payload: object) => api.inject({ method: 'POST', url: '/api/v1/plans', payload });
  for (const fields of [
    { travelers: 2 }, { travelers: '3' }, { debug: true },
    { departure: '2027-02-30T12:00:00Z' },
    { preferences: { cost: 0, transfers: 0, duration: 0 } },
  ]) {
    const reply = await post({ ...exampleQuery, ...fields });
    assert.equal(reply.statusCode, 400);
    assert.equal(reply.json().status, 'invalid_input');
  }
  const reply = await post(exampleQuery);
  assert.equal(reply.statusCode, 503);
  assert.equal(reply.json().status, 'unavailable');
  assert.doesNotMatch(reply.body, /PRIVATE/);
});
