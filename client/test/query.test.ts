import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleQuery } from '@trip/contracts';
import { initialForm, readQuery, yuanToFen } from '../src/query.js';
import { localTime, price, zone } from '../src/format.js';

test('表单完整还原共享查询，金额按整数分且时区独立于设备', () => {
  assert.deepEqual(readQuery(initialForm()).query, exampleQuery);
  const form = initialForm();
  Object.assign(form, { budget: '0.29', timezone: '-05:00', latestArrival: '2027-05-02T01:00' });
  form.bags.push('2');
  const { query } = readQuery(form);
  assert.equal(query?.travelers, 4);
  assert.deepEqual(query?.bagsByTraveler, [1, 0, 0, 2]);
  assert.equal(query?.constraints.maxTotalCostFen, 29);
  assert.equal(query?.departure, '2027-05-01T08:00:00-05:00');
  assert.equal(query?.constraints.latestArrival, '2027-05-02T01:00:00-05:00');
  assert.equal(yuanToFen('413.33'), 41333);
  assert.equal(yuanToFen('0'), 0);
});

test('空约束与零约束有不同含义', () => {
  const form = initialForm();
  form.budget = ''; form.maxTransfers = '';
  assert.deepEqual(readQuery(form).query?.constraints, { maxTotalCostFen: null, maxTransfers: null, latestArrival: null });
  form.budget = '0'; form.maxTransfers = '0';
  assert.deepEqual(readQuery(form).query?.constraints, { maxTotalCostFen: 0, maxTransfers: 0, latestArrival: null });
});

test('错误输入在发送前拦截，包括日历、偏好与不安全金额', () => {
  for (const [field, value, errorKey] of [
    ['departure', '2027-02-30T08:00', 'departure'],
    ['timezone', '+25:00', 'timezone'],
    ['budget', '1.001', 'budget'],
    ['budget', '999999999999999999', 'budget'],
    ['maxTransfers', '1.5', 'maxTransfers'],
    ['latestArrival', '2027-05-01T07:59', 'latestArrival'],
    ['destinationId', 'school', 'destinationId'],
  ] as const) {
    const form = initialForm(); form[field] = value;
    const parsed = readQuery(form);
    assert.ok(parsed.errors[errorKey], field + ': ' + value);
    assert.equal(parsed.query, undefined);
  }
  const form = initialForm();
  form.cost = form.duration = form.transfers = '0';
  assert.ok(readQuery(form).errors.preferences);
  form.cost = '60'; form.bags[0] = '-1';
  assert.ok(readQuery(form).errors.bags);
});

test('免费、未知与跨日时区显示不会混淆', () => {
  assert.equal(price(null), '待确认');
  assert.equal(price(0), '免费');
  assert.equal(price(41333), '¥413.33');
  assert.equal(localTime('2027-05-02T01:30:00+09:00'), '2027-05-02 01:30');
  assert.equal(zone('2027-05-02T01:30:00+09:00'), 'UTC+09:00');
  assert.equal(zone('2027-05-01T23:30:00Z'), 'UTC+00:00');
});
