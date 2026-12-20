import type { PlanRequest, PlannedRoute } from '@trip/contracts';

type Entry = { route: PlannedRoute; metrics: number[] };
type Layer = { entries: Entry[]; minDurationByTransfers: Map<number, number> };

function compareMetrics(a: Entry, b: Entry): number {
  for (let i = 0; i < a.metrics.length; i++) {
    if (a.metrics[i] !== b.metrics[i]) return a.metrics[i] - b.metrics[i];
  }
  return 0;
}

// 已按总价、耗时、换乘升序处理，同指标的路线一起入层。因此前面的路线只需再比较后两项。
export function dominated(best: Map<number, number>, time: number, changes: number): boolean {
  for (const [transfers, duration] of best) {
    if (transfers <= changes && duration <= time) return true;
  }
  return false;
}

function paretoLayers(group: Entry[]): Layer[] {
  group.sort(compareMetrics);
  const layers: Layer[] = [];
  for (let i = 0; i < group.length;) {
    const entry = group[i];
    // 若某层有路线支配当前路线，则此前每层也有。二分找第一个不支配它的层。
    let low = 0, high = layers.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (dominated(layers[mid].minDurationByTransfers, entry.route.durationMin, entry.route.transfers)) low = mid + 1;
      else high = mid;
    }
    if (low === layers.length) layers.push({ entries: [], minDurationByTransfers: new Map() });
    const layer = layers[low];
    const { transfers, durationMin } = entry.route;
    const best = layer.minDurationByTransfers;
    best.set(transfers, Math.min(durationMin, best.get(transfers) ?? Infinity));
    do {
      layer.entries.push(group[i++]);
    } while (i < group.length && compareMetrics(group[i], entry) === 0);
  }
  return layers;
}

// 将契约允许的小数及科学计数法权重转成同比例整数，避免浮点误差打破数学上的平分。
export function integerWeights(weights: number[]): bigint[] {
  const parts = weights.map(weight => {
    const [digits, exponent] = weight.toExponential().split('e');
    const coefficient = digits.replace('.', '');
    return { value: BigInt(coefficient), power: Number(exponent) - coefficient.length + 1 };
  });
  const minPower = Math.min(...parts.map(p => p.power));
  return parts.map(p => p.value * 10n ** BigInt(p.power - minPower));
}

function rankLayer(entries: Entry[], weights: bigint[]): PlannedRoute[] {
  if (entries.length === 1) return [entries[0].route];
  const minima = weights.map(() => Infinity);
  const maxima = weights.map(() => -Infinity);
  for (const { metrics } of entries) {
    metrics.forEach((value, i) => {
      minima[i] = Math.min(minima[i], value);
      maxima[i] = Math.max(maxima[i], value);
    });
  }
  // 极差为零时分子恒为零。其余指标通分后只需比较整数分子。
  const spans = maxima.map((max, i) => BigInt(max - minima[i] || 1));
  const denominator = spans.reduce((a, b) => a * b);
  const factors = weights.map((weight, i) => weight * (denominator / spans[i]));
  return entries.map(({ route, metrics }) => ({
    route,
    score: metrics.reduce((sum, x, i) => sum + BigInt(x - minima[i]) * factors[i], 0n),
  })).sort((a, b) => {
    if (a.score !== b.score) return a.score < b.score ? -1 : 1;
    if (a.route.routeId === b.route.routeId) return 0;
    return a.route.routeId < b.route.routeId ? -1 : 1;
  }).map(item => item.route);
}

export function rankRoutes(
  routes: readonly PlannedRoute[], preferences: PlanRequest['preferences'],
): PlannedRoute[] {
  const priced: Entry[] = [], unpriced: Entry[] = [];
  for (const route of routes) {
    const metrics = [route.durationMin, route.transfers];
    if (route.totalCostFen === null || route.quote?.complete === false) {
      unpriced.push({ route, metrics });
    } else {
      priced.push({ route, metrics: [route.totalCostFen, ...metrics] });
    }
  }
  const weights = integerWeights([preferences.cost, preferences.duration, preferences.transfers]);
  const timeAndTransfers = weights.slice(1);
  return paretoLayers(priced).flatMap(layer => rankLayer(layer.entries, weights))
    .concat(paretoLayers(unpriced).flatMap(layer => rankLayer(layer.entries, timeAndTransfers)));
}
