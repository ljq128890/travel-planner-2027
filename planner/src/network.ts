import { Value } from '@sinclair/typebox/value';
import { isDeepStrictEqual } from 'node:util';
import {
  TripSchema, type ConnectionQuery, type ConnectionResult, type PlanRequest, type Trip,
  type TransportProvider,
} from '@trip/contracts';
import { minute, type Timing } from './timing.js';

export interface NetworkOptions {
  searchHours?: number;
  timeoutMs?: number;
  now?: () => number;
  // 旧版数组没有覆盖信息。只有已知完整的本地数据才能据空集合确定无路线。
  coverage?: 'complete' | 'unverified';
  maxQueries?: number;
}

export function tripKey(t: Trip) {
  return JSON.stringify([t.source, t.id, t.mode, t.originId, t.destinationId,
    Date.parse(t.departure), Date.parse(t.arrival)]);
}

async function pooled<T>(items: Iterable<T>, load: (item: T) => Promise<void>) {
  const iterator = items[Symbol.iterator]();
  async function worker() {
    for (let next = iterator.next(); !next.done; next = iterator.next()) await load(next.value);
  }
  await Promise.all(Array.from({ length: 8 }, worker));
}

// 同一查询共享截止时间。单次慢调用最多等待 3 秒，给其他点对和接驳保留机会。
function dataReads(timeoutMs: number, maxQueries: number, asOf: number) {
  const deadline = performance.now() + timeoutMs;
  const issues = new Set<string>();
  let calls = 0;
  let unavailable = false;
  function failed(message: string) {
    issues.add(message);
    unavailable = true;
  }
  async function read<T>(what: string, fetch: () => Promise<T>): Promise<T | undefined> {
    if (calls >= maxQueries) {
      issues.add('达到交通查询次数上限');
      return;
    }
    calls++;
    let timer: NodeJS.Timeout | undefined;
    try {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new Error();
      return await Promise.race([fetch(), new Promise<never>((_, reject) => {
        timer = setTimeout(reject, Math.min(remaining, 3000));
      })]);
    } catch {
      failed(what + '查询失败或超时');
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    read, issues, failed, asOf,
    get unavailable() { return unavailable; },
    get exhausted() { return calls >= maxQueries || performance.now() >= deadline; },
  };
}

function* pairs(stops: string[], start: string, end: string) {
  for (const originId of stops) {
    if (originId === end) continue;
    for (const destinationId of stops) {
      if (destinationId !== start && destinationId !== originId) yield { originId, destinationId };
    }
  }
}

function validTrip(trip: Trip, issues: Set<string>, asOf: number) {
  if (!Value.Check(TripSchema, trip) || Date.parse(trip.arrival) <= Date.parse(trip.departure)
      || (trip.boardingCutoff && Date.parse(trip.boardingCutoff) > Date.parse(trip.departure))) {
    issues.add('部分班次字段或时间无效');
    return false;
  }
  if (Date.parse(trip.validUntil) <= asOf) {
    issues.add('部分班次数据已失效');
    return false;
  }
  return true;
}

export async function loadNetwork(
  provider: TransportProvider, query: PlanRequest, timing: Timing, options: NetworkOptions,
) {
  const data = dataReads(options.timeoutMs ?? 10_000, options.maxQueries ?? 4096, (options.now ?? Date.now)());
  const { read, issues } = data;
  if (options.coverage !== 'complete') issues.add('旧版交通数据的覆盖范围未核实');
  const { origin, destination } = query;
  const start = origin.placeId, end = destination.placeId;
  const names = new Map<string, string>();
  async function side(place: PlanRequest['origin']) {
    const [matches, hubs] = await Promise.all([
      read('地点', () => provider.searchPlaces({ keyword: place.name })),
      read('枢纽', () => provider.findHubs({ placeId: place.placeId })),
    ]);
    const ids = new Set([place.placeId]);
    for (const hub of hubs ?? []) {
      ids.add(hub.placeId);
      if (hub.placeId !== start && hub.placeId !== end) names.set(hub.placeId, hub.name);
    }
    // 不能把同名搜索结果的第一项当作用户选择的地点。
    names.set(place.placeId, matches?.find(m => m.placeId === place.placeId)?.name ?? place.name);
    return ids;
  }
  const [origins, destinations] = await Promise.all([side(origin), side(destination)]);
  const stops = [...new Set([...origins, ...destinations])];
  const earliest = Date.parse(query.departure);
  const latest = query.constraints.latestArrival;
  const until = latest ? Date.parse(latest) : earliest + (options.searchHours ?? 24) * 60 * minute;
  const departureTo = new Date(until).toISOString();

  // 起终点本身也可能是车站。保留同侧站间班次以支持高铁转飞机等多段行程。
  const schedules = new Map<string, Trip>();
  function* neededPairs() {
    for (const pair of pairs(stops, start, end)) {
      if (data.exhausted) {
        issues.add('班次查询达到时间或次数上限');
        return;
      }
      yield pair;
    }
  }
  const conflicts = new Set<string>();
  await pooled(neededPairs(), async pair => {
    const trips = await read('班次', () => provider.getSchedules({
      ...pair, departureFrom: query.departure, departureTo,
    }));
    for (const t of trips ?? []) {
      if (!validTrip(t, issues, data.asOf) || t.originId !== pair.originId || t.destinationId !== pair.destinationId
        || Date.parse(t.departure) < earliest || Date.parse(t.departure) >= until) continue;
      const key = tripKey(t);
      if (conflicts.has(key)) continue;
      if (schedules.has(key) && !isDeepStrictEqual(schedules.get(key), t)) {
        issues.add('同一班次存在冲突');
        conflicts.add(key);
        schedules.delete(key);
      } else schedules.set(key, t);
    }
  });

  const departures = new Map<string, Trip[]>();
  // 并发任务的完成顺序不决定搜索顺序。使用实际检票边界建立可换乘班次索引。
  const ordered = [...schedules.keys()].sort().map(key => schedules.get(key)!);
  for (const trip of ordered) {
    if (!departures.has(trip.originId)) departures.set(trip.originId, []);
    departures.get(trip.originId)!.push(trip);
  }
  for (const list of departures.values()) list.sort((a, b) => timing.arriveBy(a) - timing.arriveBy(b));

  const { access, onward, direct } = await connections(provider, data, timing, {
    ordered, departures, start, end, earliest, origins, destinations,
  });
  return { names, access, onward, direct, until, departures, issues, failed: data.unavailable, scheduleCount: schedules.size };
}

interface ConnectionSearch {
  ordered: Trip[];
  departures: Map<string, Trip[]>;
  start: string;
  end: string;
  earliest: number;
  origins: Set<string>;
  destinations: Set<string>;
}

async function connections(
  provider: TransportProvider, data: ReturnType<typeof dataReads>, timing: Timing, search: ConnectionSearch,
) {
  const { ordered, departures, start, end, earliest, origins, destinations } = search;
  const { read, issues } = data;
  // 相同站点、方向和时刻共享一个批量查询。每个结果写回对应的可选接驳列表。
  const requests = new Map<string, ConnectionQuery>();
  const choices = new Map<string, Trip[][]>();
  function connect(from: string, to: string, time: number, inbound: boolean) {
    const key = JSON.stringify([from, to, time, inbound]);
    if (!requests.has(key)) {
      const queryId = 'c' + requests.size;
      const at = new Date(time).toISOString();
      requests.set(key, { queryId, originId: from, destinationId: to,
        ...(inbound ? { arriveBy: at } : { departAfter: at }) });
      choices.set(queryId, []);
    }
    return choices.get(requests.get(key)!.queryId)!;
  }

  type Connections = Trip[][];
  const direct = connect(start, end, earliest, false);
  const access = new Map<Trip, Connections>();
  const linksByTrip = new Map<Trip, Connections[]>();
  for (const trip of ordered) {
    const { originId: a, destinationId: b } = trip;
    if (a === start) access.set(trip, [[]]);
    else if (origins.has(a) && timing.arriveBy(trip) >= earliest) {
      access.set(trip, connect(start, a, timing.arriveBy(trip), true));
    }
    const links: Connections[] = [];
    linksByTrip.set(trip, links);
    if (b === end) continue;
    const time = timing.departAfter(trip);
    if (destinations.has(b)) links.push(connect(b, end, time, false));
    for (const [stop, list] of departures) {
      if (stop === b || stop === a || stop === start) continue;
      if (!(origins.has(b) && origins.has(stop)) && !(destinations.has(b) && destinations.has(stop))) continue;
      if (timing.arriveBy(list.at(-1)!) > time) links.push(connect(b, stop, time, false));
    }
  }

  const batches: ConnectionQuery[][] = [];
  for (const request of requests.values()) {
    if (!batches.length || batches.at(-1)!.length === 64) batches.push([]);
    batches.at(-1)!.push(request);
  }
  await pooled(batches, async batch => {
    const results = await read('接驳', () => provider.getConnections(batch));
    if (!results) return;
    const byId = new Map<string, ConnectionResult>();
    const duplicates = new Set<string>();
    for (const result of results) {
      if (byId.has(result.queryId)) {
        issues.add('接驳结果编号重复');
        duplicates.add(result.queryId);
      } else byId.set(result.queryId, result);
    }
    for (const q of batch) {
      if (duplicates.has(q.queryId)) continue;
      const result = byId.get(q.queryId);
      if (!result || result.status === 'partial') issues.add('部分接驳数据缺失');
      if (!result || result.status === 'no_route') continue;
      if (result.status === 'unavailable') {
        data.failed('部分接驳不可用');
        continue;
      }
      if (!Array.isArray(result.routes) || !result.routes.length) {
        issues.add('部分接驳数据缺失');
        continue;
      }
      const unique = new Map<string, Trip[]>();
      for (const { segments } of result.routes) {
        if (!Array.isArray(segments) || !segments.length || !segments.every(t => validTrip(t, issues, data.asOf))
          || segments[0].originId !== q.originId
          || segments.at(-1)!.destinationId !== q.destinationId
          || segments.some((s, i) => i > 0 && (s.originId !== segments[i - 1].destinationId
            || Date.parse(s.departure) < Date.parse(segments[i - 1].arrival)))) {
          issues.add('部分接驳行程无效');
          continue;
        }
        unique.set(JSON.stringify(segments.map(tripKey)), segments);
      }
      for (const key of [...unique.keys()].sort()) choices.get(q.queryId)!.push(unique.get(key)!);
    }
  });
  const onward = new Map<Trip, Connections>();
  for (const [trip, links] of linksByTrip) {
    // 空接驳表示同站直接换乘，或本班次已直达终点。
    onward.set(trip, [[], ...links.flat()]);
  }
  return { access, onward, direct };
}

export type Network = Awaited<ReturnType<typeof loadNetwork>>;
