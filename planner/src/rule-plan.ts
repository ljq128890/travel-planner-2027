import { createHash } from 'node:crypto';
import type { PlannedRoute, PlanRequest, Segment, TransferWarning } from '@trip/contracts';
import { discover, type DiscoveryOptions, type ReadOutgoing } from './discovery.js';
import { settle } from './fares.js';
import type { PlanHandler } from './plan.js';
import { quoteForRequest, type QuoteLookup } from './quotes.js';
import { recommend } from './recommend.js';
import { prepare, type PlannerSnapshot } from './services.js';
import { journeySearch, type Journey } from './timetable.js';
import { minute, taxiWarning, transferWarnings } from './timing.js';

export interface RulePlannerOptions extends DiscoveryOptions {
  lookupQuote?: QuoteLookup;
  now?: () => number;
  searchHours?: number;
  maxExpansions?: number;
  tightMarginMin?: number;
}

function describe(
  journey: Journey, query: PlanRequest, name: (id: string) => string, tight: number,
  search: ReturnType<typeof journeySearch>,
): PlannedRoute {
  const path = [];
  for (let step = journey.end.path; step; step = step.previous.path) path.push(step);
  path.reverse();
  const warnings: TransferWarning[] = [];
  let ready = journey.departure;
  const segments: Segment[] = path.map(({ edge }, i) => {
    const { mode, source, originId, destinationId } = edge.service;
    const from = name(originId);
    let departure: string, arrival: string;
    if ('gate' in edge) {
      const margin = i === 0 ? undefined : edge.gate - ready;
      warnings.push(...transferWarnings(from, margin, tight, edge.service.lastService));
      departure = edge.service.departure;
      arrival = edge.service.arrival;
      ready = edge.arrival + edge.exit;
    } else {
      const leave = Math.max(ready, edge.open);
      ready = leave + edge.duration;
      departure = new Date(leave).toISOString();
      arrival = new Date(ready).toISOString();
    }
    return { mode, source, originId, destinationId, from, to: name(destinationId),
      departure, arrival, costFen: journey.amounts ? journey.amounts[i] : edge.fees.totalCostFen };
  });
  const lastRide = path.findLast(step => step.edge.service.mode !== 'walk');
  if (lastRide?.edge.service.mode === 'taxi' && search.onlyTaxi(lastRide.previous, journey.departure)) {
    warnings.push(taxiWarning());
  }
  const quote = settle(journey.end.fees, query.travelers);
  const key = JSON.stringify([journey.departure, ...path.map(step => step.edge.key)]);
  return {
    routeId: createHash('sha256').update(key).digest('hex').slice(0, 24),
    departure: segments[0].departure, arrival: segments.at(-1)!.arrival,
    durationMin: Math.ceil(journey.durationMs / minute), transfers: journey.transfers,
    quote, totalCostFen: quote.totalCostFen, perPersonCostFen: quote.perPersonCostFen,
    segments, warnings,
  };
}

// 固定快照与逐站读取共用同一搜索过程，整次查询均按规则结算。
export function createRulePlanner(
  source: PlannerSnapshot | ReadOutgoing, options: RulePlannerOptions = {},
): PlanHandler {
  const now = options.now ?? Date.now;
  const tight = (options.tightMarginMin ?? 15) * minute;
  const maxExpansions = options.maxExpansions ?? 50_000;
  const limits = {
    timeoutMs: options.timeoutMs ?? 10_000, maxStops: options.maxStops ?? 512,
    maxServices: options.maxServices ?? 50_000,
  };
  if (Object.values(limits).some(n => !Number.isSafeInteger(n) || n <= 0)) {
    throw new RangeError('查询超时、站点和记录上限应为正整数');
  }
  const windowMs = options.searchHours === undefined ? undefined : Math.round(options.searchHours * 60 * minute);
  if (!Number.isSafeInteger(maxExpansions) || maxExpansions < 0 || !Number.isSafeInteger(tight) || tight < 0
    || (windowMs !== undefined && (!Number.isSafeInteger(windowMs) || windowMs <= 0))) {
    throw new RangeError('请检查搜索上限、换乘提示时长和出发窗口');
  }
  return async query => {
    if (query.origin.placeId === query.destination.placeId) {
      return { status: 'invalid_input', routes: [], reason: '起点与终点不能相同' };
    }
    const gaps = new Set<string>();
    const asOf = now();
    // 首段出发窗口左闭右开，次日中转仅受最晚到达时间限制。
    const horizon = windowMs ?? (query.constraints.latestArrival ? Infinity : 24 * 60 * minute);
    const lastStart = Date.parse(query.departure) + horizon - 1;
    let snapshot = typeof source === 'function' ? await discover(source, query, asOf, lastStart, limits, gaps) : source;
    if (snapshot.status === 'unavailable') {
      return { status: 'unavailable', routes: [], reason: '交通数据暂时不可用' };
    }
    if (snapshot.status === 'no_route') {
      return { status: 'no_route', routes: [], reason: '查询时段内未查到可用交通服务' };
    }
    if (snapshot.status === 'partial' && !gaps.size) gaps.add('交通数据覆盖不完整');
    if (snapshot.services.length > limits.maxServices) {
      gaps.add('已达到交通记录读取上限');
      snapshot = { ...snapshot, services: snapshot.services.slice(0, limits.maxServices) };
    }
    const table = prepare(snapshot, query, asOf, gaps);
    const lookup = options.lookupQuote && quoteForRequest(options.lookupQuote, query.bagsByTraveler, asOf);
    const search = journeySearch(table, query, lastStart, maxExpansions, lookup);
    const { issues, excluded } = search;
    for (const gap of gaps) issues.add(gap);
    const names = new Map(snapshot.places?.map(p => [p.placeId, p.name]));
    names.set(query.origin.placeId, query.origin.name);
    names.set(query.destination.placeId, query.destination.name);
    const name = (id: string) => names.get(id) ?? id;
    const routes = recommend(search.journeys, query.preferences)
      .map(j => describe(j, query, name, tight, search));
    if (issues.size) {
      const reasons = routes.length ? [...issues] : [...issues, ...excluded];
      return { status: 'partial', routes, reason: reasons.join('，') };
    }
    if (routes.length) return { status: 'ok', routes };
    const reason = excluded.size ? [...excluded].join('，') : '查询时段内未找到能按时衔接的完整路线';
    return { status: 'no_route', routes, reason };
  };
}
