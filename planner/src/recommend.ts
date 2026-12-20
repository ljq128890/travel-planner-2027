import type { PlanRequest } from '@trip/contracts';
import { dominated, integerWeights } from './ranking.js';

type Option = {
  totalCostFen: number | null;
  durationMs: number;
  transfers: number;
  arrival: number;
};
type Preferences = PlanRequest['preferences'];

function byPrice(a: Option, b: Option) {
  const price = a.totalCostFen === b.totalCostFen ? 0
    : (a.totalCostFen ?? Infinity) - (b.totalCostFen ?? Infinity);
  return price || a.durationMs - b.durationMs || a.transfers - b.transfers || a.arrival - b.arrival;
}

const byTime = (a: Option, b: Option) => a.durationMs - b.durationMs || byPrice(a, b);
const byChanges = (a: Option, b: Option) => a.transfers - b.transfers || byPrice(a, b);

function best<T extends Option>(items: T[], compare: (a: T, b: T) => number) {
  return items.reduce((a, b) => compare(a, b) <= 0 ? a : b);
}

// 费用未知的路线单独比较，避免未知价格淘汰已知报价。相同指标优先早到。
function frontier<T extends Option>(items: T[]) {
  const times = new Map<number, number>();
  return items.sort(byPrice).filter(route => {
    if (dominated(times, route.durationMs, route.transfers)) return false;
    times.set(route.transfers, route.durationMs);
    return true;
  });
}

function score<T extends Option>(items: T[], preferences: Preferences) {
  // 缺价分组完全跳过费用项。只关心一个指标时按原值比较，保留秒级差异。
  const dimensions = [
    { value: (a: T) => a.totalCostFen!, compare: byPrice,
      weight: items.every(a => a.totalCostFen !== null) ? preferences.cost : 0 },
    { value: (a: T) => a.durationMs, compare: byTime, weight: preferences.duration },
    { value: (a: T) => a.transfers, compare: byChanges, weight: preferences.transfers },
  ].filter(d => d.weight > 0);
  if (dimensions.length <= 1) return items.toSorted(dimensions[0]?.compare ?? byTime);
  const weights = integerWeights(dimensions.map(d => d.weight));
  const anchors = dimensions.map(d => best(items, d.compare));
  const minima = dimensions.map((d, i) => d.value(anchors[i]));
  // 用各有效指标的极值路线确定尺度，避免极端报价拉低其他方案的价格差异。
  const spans = dimensions.map(({ value }, i) => {
    const range = Math.max(...anchors.map(a => value(a) - minima[i]));
    if (range) return BigInt(range);
    const gaps = items.map(a => value(a) - minima[i]).filter(g => g > 0).sort((a, b) => a - b);
    return BigInt(gaps[Math.floor(gaps.length / 2)] ?? 1);
  });
  const denominator = spans.reduce((a, b) => a * b);
  const factors = weights.map((w, i) => w * (denominator / spans[i]));
  return items.map(item => {
    const losses = dimensions.map(({ value }, i) => BigInt(value(item) - minima[i]) * factors[i]);
    return { item, worst: losses.reduce((a, b) => a > b ? a : b), sum: losses.reduce((a, b) => a + b) };
  }).sort((a, b) => {
    if (a.worst !== b.worst) return a.worst < b.worst ? -1 : 1;
    if (a.sum !== b.sum) return a.sum < b.sum ? -1 : 1;
    return byPrice(a.item, b.item);
  }).map(row => row.item);
}

// 在必选项之外补足折中方案。对每个预算比较最快可达时间，对每个耗时上限比较最低费用。
function fillGaps<T extends Option>(priced: T[], picked: Set<T>, limit: number) {
  let shortest = Infinity;
  const curve = priced.filter(p => {
    if (p.durationMs >= shortest) return false;
    shortest = p.durationMs;
    return true;
  });
  if (curve.length < 3 || picked.size >= limit) return;
  const cost = curve.map(p => p.totalCostFen!);
  const time = curve.map(p => p.durationMs);
  const dc = BigInt(cost.at(-1)! - cost[0]), dt = BigInt(time[0] - time.at(-1)!);
  const fixed = [...picked].filter(p => p.totalCostFen !== null);
  const timeGaps = curve.map((_, i) => Math.min(...fixed.filter(p => p.totalCostFen! <= cost[i])
    .map(p => p.durationMs - time[i])));
  const costGaps = curve.map((_, i) => Math.min(...fixed.filter(p => p.durationMs <= time[i])
    .map(p => p.totalCostFen! - cost[i])));

  // 两个方向的可选位置各为一段连续区间。按区间右端点从小到大选点。
  const left = new Int32Array(curve.length);
  function select(bound: bigint) {
    const extraTime = Number(bound / dc), extraCost = Number(bound / dt);
    left.fill(-1);
    let lo = 0, hi = 0;
    for (let i = 0; i < curve.length; i++) {
      while (lo < i && time[lo] - time[i] > extraTime) lo++;
      if (timeGaps[i] > extraTime) left[i] = Math.max(left[i], lo);
      hi = Math.max(hi, i);
      while (hi + 1 < curve.length && cost[hi + 1] - cost[i] <= extraCost) hi++;
      if (costGaps[i] > extraCost) left[hi] = Math.max(left[hi], i);
    }
    const extra: T[] = [];
    let last = -1;
    for (let i = 0; i < curve.length; i++) {
      if (left[i] <= last) continue;
      if (extra.length + picked.size === limit) return;
      extra.push(curve[i]);
      last = i;
    }
    return extra;
  }
  let low = 0n, high = dc * dt;
  while (low < high) {
    const mid = (low + high) / 2n;
    if (select(mid)) high = mid;
    else low = mid + 1n;
  }
  for (const item of select(low)!) picked.add(item);
}

export function recommend<T extends Option>(items: T[], preferences: Preferences): T[] {
  if (!items.length) return [];
  const limit = 5;
  const priced = frontier(items.filter(r => r.totalCostFen !== null));
  const missing = frontier(items.filter(r => r.totalCostFen === null));
  const fastest = best(items, byTime);
  const earliest = best(items, (a, b) => a.arrival - b.arrival || byPrice(a, b));
  const ranked = preferences.cost && priced.length
    ? [...score(priced, preferences), ...(missing.length ? score(missing, preferences) : [])]
    : score([...priced, ...missing], preferences);
  const picked = new Set([ranked[0], fastest, earliest]);
  if (priced.length) {
    picked.add(priced[0]);
    picked.add(best(priced, byTime));
  }
  const fewest = best(priced.length ? priced : missing, byChanges);
  if (picked.size < limit && [...picked].every(r => r.transfers > fewest.transfers)) picked.add(fewest);
  fillGaps(priced, picked, limit);
  for (const item of ranked) {
    if (picked.size >= limit) break;
    picked.add(item);
  }
  const results = ranked.filter(item => picked.has(item));
  // 最早到达的行程可能比晚些出发的另一条路线耗时更长，仍保留作选择。
  if (!results.includes(earliest)) results.push(earliest);
  return results;
}
