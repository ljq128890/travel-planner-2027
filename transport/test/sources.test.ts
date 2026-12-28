import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGateway, loadTransport, parseTickets, yuan, type TicketRequest } from '../src/provider.js';
import { at, now } from './corridor.js';
import { catalog, config, fakeSend, flight, requests, sample, train } from './supplier.js';

test('两种铁路参数按服务声明切换，合并并发请求，缓存不延长报价', async () => {
  for (const legacy of [true, false]) {
    const log: string[] = [];
    let t = now();
    const gw = createGateway({ ...config, cacheMs: 1000, now: () => t, send: fakeSend(log, legacy) });
    const load = () => gw.tickets('rail', '深圳', '广州', '2027-05-01');
    await Promise.all([load(), load()]);
    t += 999;
    assert.equal((await load()).fetched, now());
    assert.equal(log.length, 2);
    assert.equal(JSON.parse(log[1]).arguments[legacy ? 'from_city' : 'from'], '深圳');
    t++;
    await load();
    await assert.rejects(loadTransportCall(), /points_limit/);
    function loadTransportCall() { return gw.tickets('rail', '广州', '深圳', '2027-05-01'); }
    assert.equal(log.length, 3);
  }
});

test('接驳双边界、铁路跨日、航空含税与每人行李独立计算', async () => {
  const log: string[] = [];
  const { provider: p, reports } = await sample(log);
  assert.deepEqual(reports.map(r => r.accepted), [1, 1, 1]);
  assert.equal(log.at(-1), '08-00');
  const pair = { originId: 'home', destinationId: 'szx' };
  const results = await p.getConnections([{ ...pair, queryId: 'a', arriveBy: at('09:00') },
    { ...pair, queryId: 'b', departAfter: at('08:00') }, { ...pair, queryId: 'c', arriveBy: at('08:59') }]);
  assert.deepEqual(results.map(r => [r.queryId, r.routes.length]), [['a', 1], ['b', 1], ['c', 0]]);
  const window = { departureFrom: at('00:00'), departureTo: at('00:00', '02') };
  const [rail] = await p.getSchedules({ ...window, originId: 'sz', destinationId: 'gz' });
  assert.equal(Date.parse(rail.arrival), Date.parse(at('00:25', '02')));
  const [air] = await p.getSchedules({ ...window, originId: 'szx', destinationId: 'pvg' });
  const segments = [...results[0].routes[0].segments, air];
  assert.deepEqual(p.quoteRoute({ segments }, [2, 0, 1].map(checkedBags => ({ checkedBags }))), {
    complete: true, totalCostFen: 186400, perPersonCostFen: 62133,
    ticketCostFen: 174000, baggageCostFen: 10000, connectionCostFen: 2400,
  });
});

test('税费、票价、库存和到达日期未知时不补造数据', () => {
  assert.deepEqual(['0', '1.2', '0.001', '-1', '', null].map(yuan), [0, 120, null, null, null, null]);
  const parse = (row: unknown, i: number) => parseTickets([row], requests[i] as TicketRequest, at('12:00'));
  assert.equal(parse({ ...flight, tax: null }, 1).offers[0].fareFen, null);
  assert.equal(parse({ ...train, arrDayDiff: undefined }, 0).rejected, 1);
  assert.equal(parse({ ...train, seats: [{ seatName: '硬座', ticketLeft: '99' }] }, 0).offers[0].availableSeats, null);
  assert.throws(() => parseTickets({ error_code: 10 }, requests[0] as TicketRequest, at('12:00')), /business/);
});

test('失败不泄露 URL、不重试，部分来源失败时保留铁路', async () => {
  const send = fakeSend([]);
  const gateway = createGateway({ ...config, points: 25, send: (url, init) => {
    if (!init?.body) throw Error(String(url));
    return send(url, init);
  } });
  const { reports, provider } = await loadTransport(gateway, catalog, requests, { now, travelers: 3 });
  assert.deepEqual(reports.map(r => r.status), ['ok', 'points_limit', 'transport']);
  assert.deepEqual(gateway.remaining(), { points: 0, mapCalls: 0 });
  const result = await provider.readOutgoing({ placeId: 'sz', departureFrom: at('00:00'), departureTo: null,
    asOf: new Date(now()).toISOString(), signal: new AbortController().signal });
  assert.equal(result.services.length, 1);
});

test('无密钥及零预算不发请求，全部失败返回 unavailable', async () => {
  const log: string[] = [];
  const gw = createGateway({ send: fakeSend(log) });
  const { reports, provider } = await loadTransport(gw, catalog, requests, { now, travelers: 3 });
  assert.deepEqual(reports.map(r => r.status), ['points_limit', 'points_limit', 'missing_amap_key']);
  assert.equal(log.length, 0);
  assert.equal(provider.listLinks({ placeId: 'sz', from: at('05:00'), to: null,
    asOf: new Date(now()).toISOString(), direction: 'outgoing' }).status, 'unavailable');
});

test('预算竞争时只准一个付费请求，错误响应不进缓存', async () => {
  const log: string[] = [];
  const gw = createGateway({ ...config, points: 25, send: fakeSend(log) });
  const result = await Promise.allSettled([gw.tickets('rail', '深圳', '广州', '2027-05-01'),
    gw.tickets('flight', 'SZX', 'SHA', '2027-05-01')]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(log.length, 2);
  const map = createGateway({ ...config, cacheMs: 60000,
    send: async () => Response.json({ status: '0', infocode: '10001' }) });
  const query = () => map.transit('114,22', '113,22', '0755', '2027-05-01', '08:00');
  await assert.rejects(query(), /map_business/);
  await assert.rejects(query(), /map_limit/);
});

test('重复任务、冲突票种、配置错误及过长缓存', async () => {
  const log: string[] = [];
  const single = await sample(log, [requests[0], requests[0]]);
  assert.equal(log.length, 2);
  assert.equal(single.reports[0].accepted, 1);
  const air = requests[1] as TicketRequest;
  const gw = createGateway({ ...config, cacheMs: 1000, send: fakeSend([]) });
  const opts = { now, travelers: 3 };
  await assert.rejects(loadTransport(gw, catalog, [air], { ...opts, ttlMs: 10 }), /invalid_ttl/);
  const { provider, reports } = await loadTransport(gw, catalog, [air, { ...air, flightPrice: 'inclusive' },
    { ...air, cutoffSec: -5 }], opts);
  assert.deepEqual(reports.map(r => r.status), ['ok', 'partial', 'invalid_query']);
  assert.equal(provider.listLinks({ placeId: 'szx', direction: 'outgoing', asOf: new Date(now()).toISOString(),
    from: at('00:00'), to: null }).services.length, 0);
});

test('按车容量向上取整，未知容量保留未知，金额溢出失败', async () => {
  const { provider } = await sample([]);
  const trip = { mode: 'taxi' as const, id: 't', source: 'mock', departure: at('08:00'),
    arrival: at('09:00'), originId: 'a', destinationId: 'b', validUntil: at('12:00'),
    fareUnit: 'vehicle' as const, fareFen: 9000 };
  const group = Array.from({ length: 5 }, () => ({ checkedBags: 0 }));
  const quote = (capacity?: number, fareFen = 9000) =>
    provider.quoteRoute({ segments: [{ ...trip, capacity, fareFen }] }, group);
  assert.equal(quote(4).totalCostFen, 18000);
  assert.equal(quote().totalCostFen, null);
  assert.equal(quote(4, 0).totalCostFen, 0);
  assert.throws(() => quote(1, Number.MAX_SAFE_INTEGER), RangeError);
});
