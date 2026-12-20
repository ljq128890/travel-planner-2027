import { Value } from '@sinclair/typebox/value';
import {
  RouteQuoteSchema, type PlannedRoute, type PlanRequest, type PlanResponse, type RouteQuote,
  type TransportProvider, type Trip,
} from '@trip/contracts';
import { loadNetwork, type NetworkOptions, tripKey } from './network.js';
import { rankRoutes } from './ranking.js';
import { search } from './search.js';
import { createTiming, minute, taxiWarning, type TimingOptions } from './timing.js';

export interface PlannerOptions extends NetworkOptions {
  timing?: TimingOptions;
  maxExpansions?: number;
}

export type PlanHandler = (query: PlanRequest) => Promise<PlanResponse>;

function pricing(provider: TransportProvider, query: PlanRequest, issues: Set<string>) {
  const travelers = query.bagsByTraveler.map(checkedBags => ({ checkedBags }));
  const cache = new Map<string, number | null>();

  function quote(segments: Trip[]): RouteQuote | undefined {
    try {
      const q = provider.quoteRoute({ segments }, travelers);
      if (!Value.Check(RouteQuoteSchema, q)) return;
      if (!q.complete) return { ...q, totalCostFen: null, perPersonCostFen: null };
      const { ticketCostFen, baggageCostFen, connectionCostFen, totalCostFen } = q;
      if (ticketCostFen === null || baggageCostFen === null || connectionCostFen === null
        || totalCostFen !== ticketCostFen + baggageCostFen + connectionCostFen
        || q.perPersonCostFen !== Math.round(totalCostFen / travelers.length)) return;
      return q;
    } catch {
      return;
    }
  }

  // v1 整单明细尚无分段字段。只复用本地计费函数，绝不用单段之和代替整单报价。
  function costs(trips: Trip[], whole: RouteQuote) {
    if (trips.length === 1) return [whole.totalCostFen];
    const amounts = trips.map(trip => {
      const key = tripKey(trip);
      if (!cache.has(key)) cache.set(key, quote([trip])?.totalCostFen ?? null);
      return cache.get(key) ?? null;
    });
    if (whole.complete && (amounts.includes(null)
      || amounts.reduce<number>((sum, n) => sum + (n ?? 0), 0) !== whole.totalCostFen)) {
      issues.add('分段费用无法核对，请以整单报价为准');
      return trips.map(() => null);
    }
    return amounts;
  }
  return { quote, costs };
}

// 仅当同一段行程后存在全程无须打车的替代接驳，才能免去末段叫车提醒。
function taxiWarnings() {
  const alternatives = new Set<string>();
  const taxis = new Map<PlannedRoute, string>();
  function record(route: PlannedRoute, trips: Trip[]) {
    const prefix = trips.map(tripKey);
    const lastRide = trips.findLastIndex(t => t.mode !== 'walk');
    for (let i = trips.length - 1; i >= 0; i--) {
      prefix.pop();
      if (trips[i].mode === 'taxi') {
        if (i === lastRide) taxis.set(route, JSON.stringify(prefix));
        break;
      }
      alternatives.add(JSON.stringify(prefix));
    }
  }
  function apply() {
    for (const [route, key] of taxis) {
      if (!alternatives.has(key)) route.warnings.push(taxiWarning());
    }
  }
  return { record, apply };
}

export function createPlanner(provider: TransportProvider, options: PlannerOptions = {}): PlanHandler {
  const timing = createTiming(options.timing);
  const maxExpansions = options.maxExpansions ?? 50_000;
  return async query => {
    if (query.origin.placeId === query.destination.placeId) {
      return { status: 'invalid_input', routes: [], reason: '起点与终点不能相同' };
    }
    const network = await loadNetwork(provider, query, timing, options);
    const { issues, names } = network;
    const name = (id: string) => names.get(id) ?? id;
    const { quote, costs } = pricing(provider, query, issues);
    const taxis = taxiWarnings();
    const excluded = new Set<string>();
    const routes: PlannedRoute[] = [];
    let failed = network.failed;
    for (const { routeId, trips, transfers } of search(network, query, timing, excluded, maxExpansions)) {
      const price = quote(trips);
      if (!price) {
        failed = true;
        issues.add('整单报价失败或金额不一致');
        continue;
      }
      const { totalCostFen, perPersonCostFen } = price;
      if (!price.complete) issues.add('部分路线费用未知');
      const budget = query.constraints.maxTotalCostFen;
      if (budget !== null && (totalCostFen === null || totalCostFen > budget)) {
        excluded.add(totalCostFen === null ? '无法确认是否符合预算' : '超过整单预算');
        continue;
      }

      const departure = trips[0].departure, arrival = trips.at(-1)!.arrival;
      const amounts = costs(trips, price);
      const route: PlannedRoute = {
        routeId, departure, arrival, transfers, quote: price, totalCostFen, perPersonCostFen,
        durationMin: Math.ceil((Date.parse(arrival) - Date.parse(departure)) / minute),
        segments: trips.map(({ mode, originId, destinationId, departure, arrival, source }, i) => ({
          mode, originId, destinationId, from: name(originId), to: name(destinationId),
          departure, arrival, source, costFen: amounts[i],
        })),
        warnings: timing.warnings(trips, name),
      };
      taxis.record(route, trips);
      routes.push(route);
    }
    if (!routes.length) {
      if (issues.size) return {
        status: failed ? 'unavailable' : 'partial', routes, reason: [...issues, ...excluded].join('，'),
      };
      const reason = excluded.size ? [...excluded].join('，')
        : network.scheduleCount ? '未找到能按时衔接的完整路线' : '查询时段内未查到可用班次';
      return { status: 'no_route', routes, reason };
    }
    if (!issues.size) taxis.apply();
    const ranked = rankRoutes(routes, query.preferences);
    return issues.size ? { status: 'partial', routes: ranked, reason: [...issues].join('，') }
      : { status: 'ok', routes: ranked };
  };
}
