import { isDeepStrictEqual } from 'node:util';
import { Value } from '@sinclair/typebox/value';
import { DateTimeSchema, ModeSchema, type Place, type PlanRequest, type Trip } from '@trip/contracts';
import { charge, type FareRule } from './fares.js';

// 仅在 planner 内使用。一个选择覆盖一个可售区间，同车经停无需另加乘车段。
type Service = Pick<Trip, 'id' | 'originId' | 'destinationId' | 'mode' | 'source' | 'validUntil'> & FareRule;
export type Scheduled = Service & {
  runId: string;
  productId: string;
  departure: string;
  arrival: string;
  boardingCutoff: string | null;
  entrySec: number | null;
  exitSec: number | null;
  availableSeats?: number | null;
  lastService?: boolean;
};
export type Flexible = Service & {
  openAt: string;
  closeAt: string;
  durationSec: number | null;
};
export interface PlannerSnapshot {
  status: 'ok' | 'partial' | 'no_route' | 'unavailable';
  places?: readonly Place[];
  services: readonly (Scheduled | Flexible)[];
}

interface EdgeBase {
  key: string;
  fees: ReturnType<typeof charge>;
}
export type FixedEdge = EdgeBase & {
  service: Scheduled;
  gate: number;
  departure: number;
  arrival: number;
  exit: number;
  run: string;
};
export type OpenEdge = EdgeBase & {
  service: Flexible;
  open: number;
  close: number;
  duration: number;
};
export type Edge = FixedEdge | OpenEdge;

function instant(time: string | null) {
  return Value.Check(DateTimeSchema, time) ? Date.parse(time) : NaN;
}

function milliseconds(seconds: number | null) {
  return seconds !== null && seconds >= 0 && Number.isSafeInteger(seconds * 1000)
    && Number.isInteger(seconds) ? seconds * 1000 : NaN;
}

function identity(s: Scheduled | Flexible) {
  return JSON.stringify([s.source, s.id, s.originId, s.destinationId,
    ...('departure' in s ? [s.runId, s.productId, Date.parse(s.departure)]
      : [Date.parse(s.openAt), Date.parse(s.closeAt)])]);
}

function compile(
  s: Scheduled | Flexible, query: PlanRequest, now: number, issues: Set<string>,
): Edge | undefined {
  const fixed = 'departure' in s;
  const ids = [s.source, s.id, s.originId, s.destinationId];
  if (fixed) ids.push(s.runId, s.productId);
  if (!ids.every(id => typeof id === 'string' && id.trim()) || !Value.Check(ModeSchema, s.mode) || s.originId === s.destinationId
    || !['ticket', 'connection'].includes(s.feeKind) || !['person', 'vehicle'].includes(s.fareUnit)) {
    issues.add('部分交通记录字段无效');
    return;
  }
  if (!(instant(s.validUntil) > now)) {
    issues.add('部分交通数据已失效或缺少有效期');
    return;
  }
  const key = identity(s);
  const fees = charge(s, query.bagsByTraveler);
  if (fixed) {
    const { availableSeats } = s;
    if (availableSeats != null && (!Number.isSafeInteger(availableSeats) || availableSeats < 0)) {
      issues.add('部分班次余票数据无效');
      return;
    }
    const departure = instant(s.departure), arrival = instant(s.arrival);
    const cutoff = instant(s.boardingCutoff);
    const gate = cutoff - milliseconds(s.entrySec);
    const exit = s.destinationId === query.destination.placeId ? 0 : milliseconds(s.exitSec);
    if (!(Number.isSafeInteger(gate) && cutoff <= departure && departure < arrival && Number.isSafeInteger(arrival + exit))) {
      issues.add('部分班次的乘车或换乘时刻待核实');
      return;
    }
    return { key, fees, service: s, departure, arrival, gate, exit, run: JSON.stringify([s.source, s.runId]) };
  }
  const open = instant(s.openAt), close = instant(s.closeAt), duration = milliseconds(s.durationSec);
  if (!(open <= close && duration > 0 && Number.isSafeInteger(close + duration))) {
    issues.add('部分接驳的时段或耗时待核实');
    return;
  }
  return { key, fees, service: s, open, close, duration };
}

export function prepare(snapshot: PlannerSnapshot, query: PlanRequest, now: number, issues: Set<string>) {
  const fixed: FixedEdge[] = [];
  const flexible = new Map<string, OpenEdge[]>();
  const incoming = new Map<string, Edge[]>();
  const runs = new Map<string, Set<string>>();
  const unique = new Map<string, Edge | null>();
  const start = Date.parse(query.departure);
  const end = query.constraints.latestArrival ? Date.parse(query.constraints.latestArrival) : Infinity;
  for (const s of snapshot.services) {
    if (s.originId === query.destination.placeId || s.destinationId === query.origin.placeId) continue;
    const edge = compile(s, query, now, issues);
    if (!edge) continue;
    const previous = unique.get(edge.key);
    if (previous === null) continue;
    if (previous) {
      // 同一票种冲突时不受数据返回顺序影响，也不能挑较低报价冒充有效数据。
      if (!isDeepStrictEqual(previous.service, s)) {
        unique.set(edge.key, null);
        issues.add('同一交通记录存在冲突');
      }
    } else unique.set(edge.key, edge);
  }
  for (const key of [...unique.keys()].sort()) {
    const edge = unique.get(key);
    if (!edge) continue;
    const { originId, destinationId } = edge.service;
    if ('gate' in edge) {
      if (edge.gate < start || edge.arrival > end) continue;
      // 同票种的“有票”和“售罄”相互冲突时，不能先过滤掉其中一条再判定可售。
      const seats = edge.service.availableSeats;
      if (seats != null && seats < query.travelers) continue;
      fixed.push(edge);
      if (!runs.has(originId)) runs.set(originId, new Set());
      runs.get(originId)!.add(edge.run);
    } else {
      if (edge.close < start || edge.open + edge.duration > end) continue;
      if (!flexible.has(originId)) flexible.set(originId, []);
      flexible.get(originId)!.push(edge);
    }
    if (!incoming.has(destinationId)) incoming.set(destinationId, []);
    incoming.get(destinationId)!.push(edge);
  }
  // 停检早的航班可能比另一班车晚发。按最晚就绪时刻扫描才能避免错过接续。
  fixed.sort((a, b) => a.gate - b.gate);
  return { fixed, flexible, incoming, runs, start, end };
}

export type Timetable = ReturnType<typeof prepare>;
