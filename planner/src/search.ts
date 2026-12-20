import { createHash } from 'node:crypto';
import type { PlanRequest, Trip } from '@trip/contracts';
import { type Network, tripKey } from './network.js';
import type { Timing } from './timing.js';

interface Path {
  trips: Trip[];
  rides: number;
}

export function* search(
  network: Network, query: PlanRequest, timing: Timing, excluded: Set<string>, maxExpansions: number,
) {
  const { maxTransfers, latestArrival } = query.constraints;
  const earliest = Date.parse(query.departure);
  const latest = latestArrival ? Date.parse(latestArrival) : Infinity;
  const start = query.origin.placeId, end = query.destination.placeId;
  const seen = new Set<string>();
  let steps = 0;

  // 去程、跨站、末段接驳均可能含多段，必须逐段校验，不能只检查两端。
  function append(path: Path, legs: Trip[]): Path | undefined {
    if (!legs.length) return path;
    const trips = [...path.trips];
    let rides = path.rides;
    for (const leg of legs) {
      const previous = trips.at(-1);
      if (!previous && Date.parse(leg.departure) >= network.until) return;
      if (leg.originId !== (previous?.destinationId ?? start) || leg.originId === end
        || leg.destinationId === start || trips.some(t => t.destinationId === leg.destinationId)) return;
      const ready = previous ? timing.departAfter(previous) : earliest;
      // 直接从车站出发时按查询的最早出发时刻筛选，不凭空加一段换乘。
      const cutoff = previous || leg.boardingCutoff ? timing.arriveBy(leg) : Date.parse(leg.departure);
      if (ready > cutoff) {
        excluded.add('出发或换乘时间不足');
        return;
      }
      if (Date.parse(leg.arrival) > latest) {
        excluded.add('超过最晚到达时间');
        return;
      }
      if (leg.mode !== 'walk') rides++;
      if (maxTransfers !== null && rides > maxTransfers + 1) {
        excluded.add('超过换乘上限');
        return;
      }
      trips.push(leg);
    }
    return { trips, rides };
  }

  function* finish({ trips, rides }: Path) {
    // 同一行程既可能来自班次表，也可能作为接驳返回。标识与人数、价格、排序无关。
    const key = JSON.stringify(trips.map(tripKey));
    if (seen.has(key)) return;
    seen.add(key);
    const routeId = createHash('sha256').update(key).digest('hex').slice(0, 24);
    yield { routeId, trips, transfers: Math.max(0, rides - 1) };
  }

  function* extend(path: Path): Generator<{ routeId: string; trips: Trip[]; transfers: number }> {
    const last = path.trips.at(-1)!;
    for (const link of network.onward.get(last)!) {
      if (++steps > maxExpansions) return;
      const next = append(path, link);
      if (!next) continue;
      const stop = next.trips.at(-1)!.destinationId;
      if (stop === end) {
        yield* finish(next);
        continue;
      }
      // 忽略已经停止检票的班次，保留恰好能赶上的第一班。
      const departures = network.departures.get(stop) ?? [];
      const ready = timing.departAfter(next.trips.at(-1)!);
      let low = 0, high = departures.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (timing.arriveBy(departures[mid]) < ready) low = mid + 1;
        else high = mid;
      }
      for (let i = low; i < departures.length; i++) {
        if (++steps > maxExpansions) return;
        const following = append(next, [departures[i]]);
        if (following) yield* extend(following);
      }
    }
  }

  for (const direct of network.direct) {
    if (++steps > maxExpansions) {
      network.issues.add('候选组合过多，仅展示已检查的路线');
      return;
    }
    const path = append({ trips: [], rides: 0 }, direct);
    if (path) yield* finish(path);
  }
  for (const [first, ways] of network.access) {
    for (const way of ways) {
      if (++steps > maxExpansions) break;
      const path = append({ trips: [], rides: 0 }, [...way, first]);
      if (path) yield* extend(path);
    }
    if (steps > maxExpansions) {
      network.issues.add('候选组合过多，仅展示已检查的路线');
      break;
    }
  }
}
