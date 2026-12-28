import type { PlanRequest } from '@trip/contracts';
import type { PlannerSnapshot } from './services.js';

// B 的站点读取入口。每次只读取本站出发的可售区间和接驳窗口，不暴露画像、预算或搜索状态。
export type ReadOutgoing = (request: {
  placeId: string;
  departureFrom: string;
  departureTo: string | null;
  asOf: string;
  signal: AbortSignal;
}) => Promise<PlannerSnapshot>;

export interface DiscoveryOptions {
  timeoutMs?: number;
  maxStops?: number;
  maxServices?: number;
}

const unavailable: PlannerSnapshot = { status: 'unavailable', services: [] };

async function readStop(
  read: ReadOutgoing, request: Omit<Parameters<ReadOutgoing>[0], 'signal'>, limit: number,
): Promise<PlannerSnapshot> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      read({ ...request, signal: controller.signal }),
      new Promise<PlannerSnapshot>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(unavailable);
        }, limit);
      }),
    ]);
  } catch {
    return unavailable;
  } finally {
    clearTimeout(timer);
  }
}

export async function discover(
  read: ReadOutgoing, query: PlanRequest, now: number, lastStart: number,
  limits: Required<DiscoveryOptions>, issues: Set<string>,
): Promise<PlannerSnapshot> {
  const start = query.origin.placeId, end = query.destination.placeId;
  const asOf = new Date(now).toISOString();
  const from = Date.parse(query.departure);
  const until = query.constraints.latestArrival;
  const deadline = performance.now() + limits.timeoutMs;
  const firstEnd = Math.min(lastStart + 1, until ? Date.parse(until) : Infinity);
  const queue = [start], visited = new Set([start, end]);
  const services: PlannerSnapshot['services'][number][] = [];
  const places = new Map<string, string>();
  // 按批次稳定收集结果，同一站点仅查询一次。中转站查整个时段，不能只覆盖第一条到达路径。
  for (let cursor = 0; cursor < queue.length;) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      issues.add('交通查询超时');
      break;
    }
    const batch = queue.slice(cursor, cursor + 8);
    cursor += batch.length;
    const rows = await Promise.all(batch.map(placeId => readStop(read, {
      placeId, departureFrom: query.departure, asOf,
      departureTo: placeId === start ? new Date(firstEnd).toISOString() : until,
    }, Math.min(remaining, 3000))));
    for (const [i, row] of rows.entries()) {
      const stop = batch[i];
      if (!row || row.status === 'unavailable' || !Array.isArray(row.services)) {
        if (stop === start) return unavailable;
        issues.add('部分站点查询失败或超时');
        continue;
      }
      if (row.status === 'no_route') continue;
      if (row.status !== 'ok') issues.add('部分站点的可达方向未查全');
      for (const place of row.places ?? []) {
        if (place.name?.trim()) places.set(place.placeId, place.name);
      }
      for (const service of row.services) {
        if (!service || service.originId !== stop || !service.destinationId?.trim()) {
          issues.add('部分交通记录与查询站点不匹配');
          continue;
        }
        if (services.length >= limits.maxServices) {
          issues.add('已达到交通记录读取上限');
          break;
        }
        services.push(service);
        const next = service.destinationId;
        if (visited.has(next) || Date.parse(service.validUntil) <= now) continue;
        if ('departure' in service) {
          if (Date.parse(service.departure) < from || (stop === start && Date.parse(service.departure) >= firstEnd)
            || (until && Date.parse(service.arrival) > Date.parse(until))
            || (service.availableSeats != null && service.availableSeats < query.travelers)) continue;
        } else if (Date.parse(service.closeAt) < from || (stop === start && Date.parse(service.openAt) >= firstEnd)) continue;
        if (queue.length >= limits.maxStops) {
          issues.add('已达到站点查询上限');
          continue;
        }
        visited.add(next);
        queue.push(next);
      }
    }
    if (services.length >= limits.maxServices && cursor < queue.length) {
      issues.add('已达到交通记录读取上限');
      break;
    }
  }
  return {
    status: issues.size ? 'partial' : services.length ? 'ok' : 'no_route', services,
    places: [...places].map(([placeId, name]) => ({ placeId, name })),
  };
}
