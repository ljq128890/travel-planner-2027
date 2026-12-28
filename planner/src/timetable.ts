import type { PlanRequest } from '@trip/contracts';
import { accumulate, emptyFees, useTicket } from './fares.js';
import type { Settlement } from './quotes.js';
import type { Edge, Timetable } from './services.js';

// 先处理已经就绪的行程。反向计算最晚就绪时间时，使用负时刻取最大值。
class TimeQueue<T> {
  private items: { time: number; value: T }[] = [];

  get time() { return this.items[0]?.time; }

  push(time: number, value: T) {
    const heap = this.items;
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].time <= time) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = { time, value };
  }

  pop() {
    const heap = this.items, first = heap[0], last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let child = 2 * i + 1;
        if (child + 1 < heap.length && heap[child + 1].time < heap[child].time) child++;
        if (last.time <= heap[child].time) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    return first;
  }
}

// 仅使用本次正向搜索已拿到的边。忽略票权和费用，得到保守的末班衔接边界。
function deadlines(table: Timetable, destination: string) {
  const latest = new Map([[destination, table.end]]);
  const queue = new TimeQueue<string>();
  queue.push(-table.end, destination);
  while (queue.time !== undefined) {
    const { time, value: stop } = queue.pop();
    const limit = -time;
    if (latest.get(stop)! > limit) continue;
    for (const edge of table.incoming.get(stop) ?? []) {
      let at: number;
      if ('gate' in edge) {
        if (edge.arrival + edge.exit > limit) continue;
        at = edge.gate;
      } else {
        at = Math.min(limit - edge.duration, edge.close);
        if (at < edge.open) continue;
      }
      const { originId } = edge.service;
      if (at < table.start || at <= (latest.get(originId) ?? -Infinity)) continue;
      latest.set(originId, at);
      queue.push(-at, originId);
    }
  }
  return latest;
}

// 有些供应商只给整单价格。沿来路标记可能被整单重计的前缀，单买价不能作为这些前缀的下界。
function deferredPrices(table: Timetable, latest: Map<string, number>) {
  const deferred = new Set<string>();
  for (const [at, incoming] of table.incoming) {
    if (!latest.has(at)) continue;
    for (const { service } of incoming) {
      if (service.requiresQuote) deferred.add(service.originId);
    }
  }
  for (const stop of deferred) {
    for (const { service } of table.incoming.get(stop) ?? []) deferred.add(service.originId);
  }
  return deferred;
}

interface Label {
  at: string;
  ready: number;
  latestStart: number;
  span: number;
  rides: number;
  fees: typeof emptyFees;
  rights: readonly string[];
  requiresQuote?: boolean;
  run?: string;
  path?: { previous: Label; edge: Edge };
}

export interface Journey {
  end: Label;
  departure: number;
  arrival: number;
  durationMs: number;
  totalCostFen: number | null;
  transfers: number;
  amounts?: (number | null)[];
}

function covers(a: Label, b: Label) {
  const x = a.fees.totalCostFen, y = b.fees.totalCostFen;
  return a.rides <= b.rides && a.latestStart >= b.latestStart && a.span <= b.span
    && (x === null ? y === null : y !== null && x <= y);
}

export function journeySearch(
  table: Timetable, query: PlanRequest, lastStart: number, maxExpansions: number,
  lookup?: (edges: Edge[]) => Settlement | undefined,
) {
  const { maxTotalCostFen: budget, maxTransfers } = query.constraints;
  const destination = query.destination.placeId;
  const latest = deadlines(table, destination);
  const deferred = deferredPrices(table, latest);
  const root: Label = {
    at: query.origin.placeId, ready: table.start, latestStart: lastStart, span: 0,
    fees: emptyFees, rights: [], rides: 0,
  };
  const issues = new Set<string>(), excluded = new Set<string>();
  const journeys: Journey[] = [];
  let work = 0;
  // 只限制上车次数仍可能耗在大批同站比较或长行程核价上。两个上限由所有复查共用。
  let remainingChecks = Math.max(1024, maxExpansions * 32);

  // 末段叫车复查复用同一份时刻表、票权与剩余预算，找到第一条可行替代就结束。
  function scan(initial: Label, withoutTaxi: boolean) {
    const pending = new TimeQueue<Label>();
    const active = new Map<string, Map<string, Label[]>>();
    let found = false, stopped = false;
    pending.push(initial.ready, initial);

    function allowChecks(count: number) {
      remainingChecks -= count;
      if (remainingChecks >= 0) return true;
      issues.add('候选组合过多，部分路线尚未核实');
      stopped = true;
      return false;
    }

    function advance(from: Label, edge: Edge) {
      const s = edge.service;
      if (withoutTaxi && s.mode === 'taxi') return;
      if (++work > maxExpansions) {
        issues.add('达到搜索上限，部分候选尚未核实');
        stopped = true;
        return;
      }
      const at = s.destinationId, limit = latest.get(at);
      if (limit === undefined) return;
      const rides = from.rides + Number(s.mode !== 'walk');
      if (maxTransfers !== null && rides - 1 > maxTransfers) {
        excluded.add('超过换乘上限');
        return;
      }
      let ready: number, latestStart: number, span: number, run: string | undefined;
      if ('gate' in edge) {
        // 同一运营班次的连续区间必须使用可售直达票，不能拆成两次上车。
        if (from.run === edge.run || (!from.path && edge.departure > lastStart)) return;
        ready = edge.arrival + edge.exit;
        latestStart = from.path ? Math.min(from.latestStart, edge.gate - from.span) : edge.departure;
        span = 0;
        if (table.runs.get(at)?.has(edge.run)) run = edge.run;
      } else {
        if (from.ready > edge.close || (!from.path && edge.open > lastStart)) return;
        ready = Math.max(from.ready, edge.open) + edge.duration;
        latestStart = Math.min(from.latestStart, edge.close - from.span);
        span = from.span + edge.duration;
      }
      if (ready > limit) return;
      if (!allowChecks(from.rights.length)) return;
      const rights = useTicket(from.rights, s);
      if (!rights) return;
      let fees = accumulate(from.fees, edge.fees);
      const requiresQuote = from.requiresQuote || s.requiresQuote;
      let amounts: (number | null)[] | undefined;
      if (at === destination && requiresQuote && lookup) {
        const edges = [edge];
        for (let step = from.path; step; step = step.previous.path) {
          if (!allowChecks(1)) return;
          edges.push(step.edge);
        }
        const settlement = lookup(edges.reverse());
        if (settlement) ({ fees, amounts } = settlement);
      }
      const price = fees.totalCostFen;
      if ('gate' in edge && edge.service.availableSeats === null) issues.add('部分班次余票待核实');
      const pendingPrice = at !== destination && (requiresQuote || deferred.has(at));
      if (!pendingPrice && price === null) {
        issues.add('部分路线费用待核实');
        if (budget !== null) {
          excluded.add('无法确认是否符合预算');
          return;
        }
      } else if (!pendingPrice && budget !== null && price !== null && price > budget) {
        excluded.add('超过整单预算');
        return;
      }
      const next: Label = {
        at, ready, latestStart, span, rides, fees, rights, run, requiresQuote, path: { previous: from, edge },
      };
      if (at !== destination) {
        pending.push(ready, next);
        return;
      }
      if (withoutTaxi) {
        found = stopped = true;
        return;
      }
      // 以 d 出门时，沿灵活接驳的就绪时刻为 max(ready, d + span)。
      // 固定最早抵达时刻后反推最晚出门时间，避免把在家等待计入全程。
      const departure = Math.min(latestStart, ready - span);
      journeys.push({
        end: next, departure, arrival: ready, durationMs: ready - departure,
        totalCostFen: price, transfers: Math.max(0, rides - 1), amounts,
      });
    }

    function release(until: number) {
      while (!stopped && pending.time !== undefined && pending.time <= until) {
        const { value: label } = pending.pop();
        const groups = active.get(label.at) ?? new Map<string, Label[]>();
        const opaque = lookup && (label.requiresQuote || deferred.has(label.at));
        const key = opaque ? 'quote' : JSON.stringify([label.run, label.rights]);
        const list = groups.get(key) ?? [];
        // 整单优惠可能取决于具体来路。保留待核价的票种组合，不能用单买价支配它们。
        if (!opaque) {
          if (!allowChecks(list.length)) return;
          if (list.some(old => covers(old, label))) continue;
          let kept = 0;
          for (const old of list) {
            if (!covers(label, old)) list[kept++] = old;
          }
          list.length = kept;
        }
        list.push(label);
        groups.set(key, list);
        active.set(label.at, groups);
        for (const edge of table.flexible.get(label.at) ?? []) {
          advance(label, edge);
          if (stopped) return;
        }
      }
    }

    scanFixed: for (const edge of table.fixed) {
      if (stopped) break;
      if (edge.gate < initial.ready || edge.arrival + edge.exit > (latest.get(edge.service.destinationId) ?? -Infinity)) continue;
      release(edge.gate);
      if (stopped) break;
      for (const group of active.get(edge.service.originId)?.values() ?? []) {
        for (const label of group) {
          advance(label, edge);
          if (stopped) break scanFixed;
        }
      }
    }
    release(Infinity);
    return found;
  }

  scan(root, false);
  function onlyTaxi(prefix: Label, departure: number) {
    if (issues.size) return false;
    const alternative = scan(prefix.path ? {
      ...prefix, ready: Math.max(prefix.ready, departure + prefix.span), latestStart: departure, span: 0,
    } : root, true);
    return !alternative && !issues.size;
  }
  return { journeys, issues, excluded, onlyTaxi };
}
