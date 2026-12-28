import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway, decodeTripmatch, loadTransport, parseTickets, type TicketRequest } from '../src/provider.js';
import { catalog, config, fakeSend, requests, train } from './supplier.js';
import { now, at } from './corridor.js';

const blocks = (...texts: string[]) => ({ content: texts.map(text => ({ type: 'text', text })) });

test('铁路字典文本经过双层 data 解包，按时间戳保留跨日与区间席别', () => {
  const dep = Date.parse(at('23:45')) / 1000;
  const text = "Train tickets: {'code': 200, 'data': {'code': 0, 'data': [" +
    "{'trainNumber': 'EXAMPLE', 'fromStation': '深圳北', 'toStation': '广州南', " +
    "'fromTime': '23:45', 'toTime': '00:25', 'fromTimeStamp': " + dep + ", 'toTimeStamp': " + (dep + 2400) +
    ", 'seatLists': [{'seatName': 'A', 'seatPrice': 12.5, 'ticketLeft': 3}, " +
    "{'seatName': 'B', 'seatPrice': None, 'ticketLeft': 99}]}]}}";
  const { offers, rejected } = parseTickets(decodeTripmatch(blocks(text)), requests[0] as TicketRequest, at('23:00'));
  assert.equal(rejected, 0);
  assert.deepEqual(offers.map(s => [s.productId, s.fareFen, s.availableSeats]), [['A', 1250, 3], ['B', null, null]]);
  assert.equal(Date.parse(offers[0].arrival), Date.parse(at('00:25', '02')));
});

test('字典转写只处理值，保留引号与字面文本，拒绝表达式及内层错误', () => {
  assert.deepEqual(decodeTripmatch(blocks("Result: {'data': [True, False, None, 'True None', 'A\\'B', 'C\"D']}")),
    [true, false, null, 'True None', "A'B", 'C"D']);
  assert.throws(() => decodeTripmatch(blocks("Train tickets: {'data': [someFunction()]}")), /mcp_invalid_json/);
  const failed = decodeTripmatch(blocks("Train tickets: {'code': 200, 'data': {'code': 400, 'data': []}}"));
  assert.throws(() => parseTickets(failed, requests[0] as TicketRequest, at('23:00')), /business/);
});

test('兼容结构化、带标题、分块和独立说明文本的模拟票务响应', () => {
  const data = [train];
  const json = JSON.stringify({ error_code: 0, data });
  for (const result of [
    { structuredContent: { data } }, blocks(json), blocks('结果：' + json),
    blocks('说明', json), blocks('```json\n' + json + '\n```'),
    blocks(json.slice(0, 20), json.slice(20)), blocks(JSON.stringify(json)),
  ]) assert.deepEqual(decodeTripmatch(result), data);
});

test('非 JSON、残缺或歧义结果拒绝，错误不携带原文', () => {
  assert.throws(() => decodeTripmatch(blocks()), /mcp_empty/);
  assert.throws(() => decodeTripmatch(blocks('sensitive')), { message: 'mcp_text' });
  assert.throws(() => decodeTripmatch(blocks('{"data":[{}')), /mcp_invalid_json/);
  assert.throws(() => decodeTripmatch(blocks('[]','{}')), /mcp_ambiguous/);
  assert.throws(() => decodeTripmatch(blocks('{"error_code":10}')), /business/);
});

test('首个收费响应无法使用就停，100 分预算只预扣一次，地图独立', async () => {
  for (const [response, status] of [
    ['说明', 'mcp_text'], ['{"unexpected":1}', 'schema'], ['[{"bad":1}]', 'partial'],
  ]) {
    let paid = 0;
    const fallback = fakeSend([]);
    const gw = createGateway({ ...config, points: 100, send: async (url, init) => {
      if (init?.body && JSON.parse(String(init.body)).method === 'tools/call') {
        paid++;
        return Response.json({ id: 1, result: blocks(response) });
      }
      return fallback(url, init);
    } });
    const { reports } = await loadTransport(gw, catalog, requests, { travelers: 3, now });
    assert.deepEqual(reports.map(r => r.status), [status, 'tripmatch_paused', 'ok']);
    assert.equal(gw.remaining().points, 75);
    assert.equal(paid, 1);
    if (status === 'mcp_text') {
      assert.equal(gw.replayFailure(result => Array.isArray(result.content)), true);
      assert.throws(() => gw.replayFailure(), /mcp_text/);
      gw.forgetFailure();
      assert.throws(() => gw.replayFailure(), /no_replay/);
      assert.equal(paid, 1);
    }
  }
});
