import { Value } from '@sinclair/typebox/value';
import { isDeepStrictEqual } from 'node:util';
import { CountSchema, DateTimeSchema } from '@trip/contracts';
import { business, items, object, type Gateway } from './gateway.js';
import { createTransportProvider, tripmatchSeats, type NetworkSnapshot, type Service } from './rail.js';

type Row = Record<string, unknown>;
type Catalog = Omit<NetworkSnapshot, 'offers' | 'unavailable'>;
export interface TicketRequest {
  mode: 'rail' | 'flight';
  from: string;
  to: string;
  date: string;
  // 精确站名或机场三字码映射，不能用城市代码代替机场。
  ids: Record<string, string>;
  cutoffSec: number;
  entrySec: number;
  exitSec: number;
  flightPrice?: 'base' | 'inclusive';
  // 仅用于已独立确认的具体航班日期及舱位。
  bags?: Record<string, { includedBags: number; extraBagFen: number | null }>;
}
export interface TransitRequest {
  mode: 'transit';
  originId: string;
  destinationId: string;
  origin: string;
  destination: string;
  city: string;
  departure: string;
}
export type SourceRequest = TicketRequest | TransitRequest;

function str(v: unknown) {
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
}
function count(v: unknown) {
  return /^\d+$/.test(str(v)) && Number.isSafeInteger(Number(v)) ? Number(v) : null;
}
export function yuan(v: unknown) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(str(v));
  if (!match) return null;
  return count(match[1] + (match[2] ?? '').padEnd(2, '0'));
}
function flightFare(price: unknown, row: Row, basis: TicketRequest['flightPrice']) {
  const fare = yuan(price);
  if (fare === null || (basis !== 'base' && basis !== 'inclusive')) return null;
  if (basis === 'inclusive') return fare;
  const tax = yuan(row.tax), oil = yuan(row.oilfee);
  return tax === null || oil === null ? null : count(fare + tax + oil);
}
function iso(ms: number) { return new Date(ms).toISOString(); }
function localDate(ms: number) { return iso(ms + 28800000).slice(0, 10); }
function timestamp(v: unknown, date: string) {
  let s = str(v).replace(' ', 'T');
  if (/^\d{10}(\d{3})?$/.test(s)) return Number(s) * (s.length === 10 ? 1000 : 1);
  if (/^\d\d:\d\d(:\d\d)?$/.test(s)) s = date + 'T' + s;
  if (/T\d\d:\d\d$/.test(s)) s += ':00';
  if (/T\d\d:\d\d:\d\d$/.test(s)) s += '+08:00';
  return Value.Check(DateTimeSchema, s) ? Date.parse(s) : NaN;
}

export function parseTickets(raw: unknown, q: TicketRequest, validUntil: string) {
  const payload = business(raw), body = object(payload);
  const rows = Array.isArray(payload) ? payload :
    body.list ?? body.trains ?? body.trainList ?? body.flights ?? body.flightList ?? body.result;
  if (!Array.isArray(rows)) throw Error('schema');
  const rail = q.mode === 'rail';
  const offers: Service[] = [];
  let rejected = 0;
  for (const item of rows) {
    const r = object(item);
    const no = str(rail ? r.trainNo ?? r.trainCode ?? r.trainNumber ?? r.trainNum : r.flightNo ?? r.flightNumber ?? r.FlightNo ?? r.flightno);
    const a = str(rail ? r.fromStationName ?? r.fromStation ?? r.departStation ?? r.startStation ?? r.depStation : r.depAirportCode ?? r.depCode ?? r.FlightDepcode ?? r.flightdepcode);
    const b = str(rail ? r.toStationName ?? r.toStation ?? r.arriveStation ?? r.endStation ?? r.arrStation : r.arrAirportCode ?? r.arrCode ?? r.FlightArrcode ?? r.flightarrcode);
    const originId = q.ids[a], destinationId = q.ids[b];
    const dep = timestamp(r.fromTimeStamp ?? r.fromTime ?? r.departureTime ?? r.departTime ?? r.depTime ?? r.startTime ?? r.FlightDeptimePlanDate ?? r.flightdeptimeplandate, str(r.depDate) || q.date);
    const arrivalTime = r.toTimeStamp ?? r.toTime ?? r.arrivalTime ?? r.arriveTime ?? r.arrTime ?? r.endTime ?? r.FlightArrtimePlanDate ?? r.flightarrtimeplandate;
    let arr = timestamp(arrivalTime, str(r.arrDate) || q.date);
    const offset = count(r.arrDayDiff ?? r.arrivalDayOffset);
    if (!r.arrDate && /^\d\d:/.test(str(arrivalTime))) {
      if (offset !== null) arr += offset * 86400000;
      else if (arr <= dep) {
        const minutes = count(r.durationMin);
        if (minutes && (dep + minutes * 60000 - arr) % 86400000 === 0) arr = dep + minutes * 60000;
      }
    }
    const products = rail ? r.seatLists ?? r.seats ?? r.seatList ?? r.seatInfo ?? r.ticketList ?? r.prices
      : r.cabins ?? r.cabinList ?? r.prices ?? r.priceList;
    const choices = Array.isArray(products) ? products : products == null ? [r] : [];
    if (!no || !a || !b || !Object.hasOwn(q.ids, a) || !Object.hasOwn(q.ids, b) || originId === destinationId
      || (r.arrDayDiff != null && offset === null) || (r.arrivalDayOffset != null && offset === null)
      || !Number.isFinite(dep) || localDate(dep) !== q.date || !(arr > dep) || !choices.length) {
      rejected++;
      continue;
    }
    for (const choice of choices) {
      const c = object(choice);
      const productId = str(rail ? c.seatName ?? c.seatType ?? c.seatTypeName ?? c.seatCode : c.cabin ?? c.cabinCode ?? c.cabincode ?? c.cabinClass);
      if (!productId) { rejected++; continue; }
      const runId = q.date + '/' + no;
      const rule = !rail && q.bags?.[runId + '/' + productId];
      offers.push({
        mode: q.mode, originId, destinationId, source: 'tripmatch', runId, productId,
        id: JSON.stringify([runId, originId, destinationId, productId]), validUntil,
        departure: iso(dep), arrival: iso(arr), boardingCutoff: iso(dep - q.cutoffSec * 1000),
        entrySec: q.entrySec, exitSec: q.exitSec, fareUnit: 'person',
        availableSeats: tripmatchSeats(count(c.ticketLeft ?? c.availableSeats ?? (rail ? undefined : c.seatnum))),
        fareFen: rail ? yuan(c.seatPrice) : flightFare(c.price ?? c.ticketPrice, r, q.flightPrice),
        ...(rule ? { includedBags: rule.includedBags, extraBagFen: rule.extraBagFen } : {}),
      });
    }
  }
  return { offers, rejected };
}

export function parseTransit(raw: unknown, q: TransitRequest, validUntil: string) {
  const rows = object(raw).transits;
  if (!Array.isArray(rows)) throw Error('schema');
  const offers: Service[] = [];
  let rejected = 0;
  for (const [i, item] of rows.entries()) {
    const row = object(item), cost = object(row.cost);
    const duration = count(cost.duration ?? row.duration);
    const segments = items(row.segments);
    const lines = segments.flatMap(s => items(object(object(s).bus).buslines));
    const fees = new Set(segments.map(s => object(object(s).cost).transit_fee)
      .filter(f => f != null).map(yuan));
    const segmentFee = fees.size === 1 ? [...fees][0] : null;
    if (!duration || duration > 86400 || !lines.length) { rejected++; continue; }
    const runId = JSON.stringify([q.originId, q.destinationId, q.departure, i]);
    offers.push({
      id: runId, runId, productId: 'transit', source: 'amap-estimate', validUntil,
      originId: q.originId, destinationId: q.destinationId, departure: q.departure,
      arrival: iso(Date.parse(q.departure) + duration * 1000), boardingCutoff: q.departure,
      entrySec: 0, exitSec: 0, availableSeats: null,
      mode: lines.every(l => /地铁|轻轨/.test(str(object(l).type))) ? 'metro' : 'bus',
      fareUnit: 'person', fareFen: cost.transit_fee == null && row.transit_fee == null
        ? segmentFee : yuan(cost.transit_fee ?? row.transit_fee),
    });
  }
  return { offers, rejected };
}

export async function loadTransport(gateway: Gateway, catalog: Catalog, requests: SourceRequest[],
  options: { travelers: number; now?: () => number; ttlMs?: number; ugc?: Service[] }) {
  const ttl = options.ttlMs ?? 60000;
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 300000 || gateway.cacheMs > ttl) throw Error('invalid_ttl');
  const ids = new Set(catalog.stations.map(s => s.placeId));
  const ugc = options.ugc ?? [];
  if (ugc.some(s => s.source !== 'ugc')) throw Error('invalid_ugc');
  createTransportProvider({ ...catalog, offers: ugc }, options);
  const reports: { mode: string; status: string; accepted: number; rejected: number }[] = [];
  const unique = new Map<string, Service | null>();
  const requested = new Set<string>();
  for (const q of requests) {
    if (!q || !['rail', 'flight', 'transit'].includes(q.mode)) {
      reports.push({ mode: 'unknown', status: 'invalid_query', accepted: 0, rejected: 0 });
      continue;
    }
    const signature = JSON.stringify(q);
    if (requested.has(signature)) continue;
    requested.add(signature);
    let receivedTickets = false;
    try {
      let parsed;
      if (q.mode === 'transit') {
        if (!ids.has(q.originId) || !ids.has(q.destinationId) || q.originId === q.destinationId
          || !Value.Check(DateTimeSchema, q.departure) || Date.parse(q.departure) % 60000) throw Error('invalid_query');
        const local = iso(Date.parse(q.departure) + 28800000);
        const r = await gateway.transit(q.origin, q.destination, q.city, local.slice(0, 10), local.slice(11, 16));
        parsed = parseTransit(r.value, q, iso(r.fetched + ttl));
      } else {
        if (![q.cutoffSec, q.entrySec, q.exitSec].every(n =>
          Value.Check(CountSchema, n) && n <= 86400) || !Object.values(q.ids).every(id => ids.has(id))
          || (q.flightPrice !== undefined && !['base', 'inclusive'].includes(q.flightPrice))
          || Object.values(q.bags ?? {}).some(b => !Value.Check(CountSchema, b.includedBags)
            || (b.extraBagFen !== null && !Value.Check(CountSchema, b.extraBagFen)))
          || Object.keys(q.ids).length < 2) throw Error('invalid_query');
        const r = await gateway.tickets(q.mode, q.from, q.to, q.date);
        receivedTickets = true;
        parsed = parseTickets(r.value, q, iso(r.fetched + ttl));
        if (!parsed.offers.length && parsed.rejected) gateway.pauseTickets();
      }
      const batch = new Map<string, Service>();
      for (const s of parsed.offers) {
        if (gateway.injected) s.source = 'fixture-' + s.source;
        const key = JSON.stringify([s.source, s.runId, s.productId, s.originId, s.destinationId]);
        const prior = batch.get(key) ?? unique.get(key);
        if (prior === undefined) batch.set(key, s);
        else if (!prior || !isDeepStrictEqual({ ...prior, validUntil: s.validUntil }, s)) {
          unique.set(key, null);
          batch.delete(key);
          parsed.rejected++;
        }
      }
      createTransportProvider({ ...catalog, offers: [...batch.values()] }, options);
      for (const [key, s] of batch) unique.set(key, s);
      reports.push({ mode: q.mode, status: parsed.rejected ? 'partial' : 'ok',
        accepted: batch.size, rejected: parsed.rejected });
    } catch (err) {
      if (receivedTickets) gateway.pauseTickets();
      const message = err instanceof Error ? err.message : '';
      reports.push({ mode: q.mode, status: /^(http_\d{3}|invalid_query|missing_\w+_key|points_limit|map_limit|schema|timeout|transport|map_business|business|rpc|mcp_empty|mcp_ambiguous|mcp_invalid_json|mcp_text|tripmatch_paused)$/.test(message)
        ? message : 'invalid_data', accepted: 0, rejected: 0 });
    }
  }
  const now = (options.now ?? Date.now)();
  const offers = [...ugc, ...[...unique.values()].filter((s): s is Service => s !== null)]
    .filter(s => Date.parse(s.validUntil) > now);
  const unavailable = !offers.length && !reports.some(r => r.status === 'ok' && !r.accepted);
  return { reports, provider: createTransportProvider({ ...catalog, offers, unavailable }, options) };
}
