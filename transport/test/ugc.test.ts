import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleSnapshot } from '@trip/contracts';
import { createUgcStore } from '../src/provider.js';
import { at } from './corridor.js';

test('D 后台同步，失败保留、拒绝旧版本、有效空快照下架', async () => {
  let t = Date.parse(at('00:00'));
  const store = createUgcStore(() => t);
  const day = () => store.day('2027-05-01');
  async function update(ok: boolean) {
    const job = store.start('http://localhost', 5000, async url => {
      assert.equal(String(url), 'http://localhost/internal/v1/ugc/routes');
      return ok ? Response.json(exampleSnapshot) : new Response(null, { status: 500 });
    });
    await job.ready;
    job.stop();
    return job.status();
  }
  assert.equal(await update(true), 'ok');
  assert.equal(day().offers[0].departure, at('06:30'));
  assert.equal(await update(false), 'failed');
  assert.equal(store.replace({ ...exampleSnapshot, version: 17, routes: [] }), false);
  assert.equal(day().offers.length, 1);
  assert.equal(store.replace({ ...exampleSnapshot, version: 19, routes: [] }), true);
  assert.equal(day().offers.length, 0);
  store.replace({ ...exampleSnapshot, version: 20 });
  t = Date.parse(exampleSnapshot.routes[0].validUntil);
  assert.equal(day().offers.length, 0);
});
