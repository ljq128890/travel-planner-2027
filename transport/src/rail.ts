import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  CountSchema, DateTimeSchema, PlaceSchema, TextSchema, TripSchema,
  type Hub, type Place, type TransportProvider, type Trip,
} from '@trip/contracts';
import { quoteRoute } from './quote.js';

// 原始数据适配器应先确认区间可上下客。每条记录只描述一个独立票种。
const RailSchema = Type.Object({
  ...TripSchema.properties,
  mode: Type.Literal('rail'),
  fareUnit: Type.Literal('person'),
  boardingCutoff: DateTimeSchema,
  runId: TextSchema,
  productId: TextSchema,
  entrySec: CountSchema,
  exitSec: CountSchema,
  availableSeats: Type.Union([CountSchema, Type.Null()]),
}, { additionalProperties: false });
export type RailOffer = Static<typeof RailSchema>;
const ServiceSchema = Type.Object({
  ...RailSchema.properties, mode: TripSchema.properties.mode, fareUnit: TripSchema.properties.fareUnit,
}, { additionalProperties: false });
export type Service = Static<typeof ServiceSchema>;
export interface NetworkSnapshot extends Omit<RailSnapshot, 'offers'> {
  offers: Service[];
  airports?: string[];
  unavailable?: boolean;
}

export interface RailSnapshot {
  stations: Place[];
  nearby: Record<string, string[]>;
  offers: RailOffer[];
}

interface WindowQuery {
  placeId: string;
  from: string;
  to: string | null;
  direction: 'outgoing' | 'incoming';
  asOf: string;
}

interface OutgoingRequest {
  placeId: string;
  departureFrom: string;
  departureTo: string | null;
  asOf: string;
  signal: AbortSignal;
}

function instant(value: string) {
  if (!Value.Check(DateTimeSchema, value)) throw new TypeError('需要带时区的有效时间');
  return Date.parse(value);
}

// 专用于飞常准的未确认占位值。其他来源的 99 可能是实际库存。
export function tripmatchSeats(value: unknown): number | null {
  return Value.Check(CountSchema, value) && value !== 99 ? value : null;
}

export function createRailProvider(input: RailSnapshot, options: { travelers: number; now?: () => number }) {
  if (!input.offers.every(row => Value.Check(RailSchema, row))) throw Error('铁路记录无效');
  return createTransportProvider(input, options);
}

export function createTransportProvider(input: NetworkSnapshot, options: { travelers: number; now?: () => number }) {
  const { travelers, now = Date.now } = options;
  if (!Number.isSafeInteger(travelers) || travelers < 1) throw new RangeError('人数必须为正整数');
  const { stations, nearby, offers, airports = [], unavailable } = structuredClone(input);
  const places = new Map<string, Place>();
  for (const station of stations) {
    if (!Value.Check(PlaceSchema, station) || places.has(station.placeId)) throw new TypeError('车站无效或重复');
    places.set(station.placeId, station);
  }
  const hubs = new Map<string, Hub[]>();
  for (const [id, ids] of Object.entries(nearby)) {
    hubs.set(id, [...new Set(ids)].map(placeId => {
      const station = places.get(placeId);
      if (!station) throw new TypeError('未知枢纽');
      return { ...station, kind: airports.includes(placeId) ? 'airport' : 'rail_station' };
    }));
  }

  const outgoing = new Map<string, Service[]>();
  const incoming = new Map<string, Service[]>();
  const byTicket = new Map<string, Service>();
  function ticketId(offer: Pick<Service, 'source' | 'runId' | 'productId' | 'originId' | 'destinationId'>) {
    return JSON.stringify([offer.source, offer.runId, offer.productId, offer.originId, offer.destinationId]);
  }
  for (const offer of offers) {
    if (!Value.Check(ServiceSchema, offer) || !places.has(offer.originId) || !places.has(offer.destinationId)
      || offer.originId === offer.destinationId || instant(offer.boardingCutoff) > instant(offer.departure)
      || instant(offer.departure) >= instant(offer.arrival)) throw new TypeError('交通区间无效');
    const key = ticketId(offer);
    if (byTicket.has(key)) throw new TypeError('同一运行实例的区间票种重复');
    byTicket.set(key, offer);
    if (!outgoing.has(offer.originId)) outgoing.set(offer.originId, []);
    if (!incoming.has(offer.destinationId)) incoming.set(offer.destinationId, []);
    outgoing.get(offer.originId)!.push(offer);
    incoming.get(offer.destinationId)!.push(offer);
  }

  const ticket = (t: Trip) => t.mode === 'rail' || t.mode === 'flight';
  function asTrip(service: Service): Trip {
    const { runId, productId, entrySec, exitSec, availableSeats, ...trip } = service;
    return { ...trip, id: ticketId(service) };
  }
  // 逆查直接按完整抵达时刻索引，保留前一日发车的列车。
  function listLinks({ direction, placeId, from, to, asOf }: WindowQuery) {
    const start = instant(from), end = to === null ? Infinity : instant(to), at = instant(asOf);
    if (end < start) throw new RangeError('时间窗倒置');
    const forward = direction === 'outgoing';
    const rows = (forward ? outgoing : incoming).get(placeId) ?? [];
    const services = rows.filter(row => {
      const time = Date.parse(forward ? row.departure : row.arrival);
      return start <= time && time < end && Date.parse(row.validUntil) > at;
    }).map(row => ({
      ...row, feeKind: ticket(row) ? 'ticket' as const : 'connection' as const,
      availableSeats: ticket(row) ? row.availableSeats : undefined,
      // B 对完全缺省的行李规则按免费处理，航班必须显式标记未知。
      ...(row.mode === 'flight' && row.includedBags === undefined ? { extraBagFen: null } : {}),
    }));
    // 局部快照不能证明其他方向无车。
    return { status: unavailable ? 'unavailable' as const : 'partial' as const, services };
  }

  async function readOutgoing(q: OutgoingRequest) {
    q.signal.throwIfAborted();
    const result = listLinks({ direction: 'outgoing', placeId: q.placeId,
      from: q.departureFrom, to: q.departureTo, asOf: q.asOf });
    const ids = new Set([q.placeId, ...result.services.map(s => s.destinationId)]);
    return { ...result, places: [...ids].filter(id => places.has(id)).map(id => ({ ...places.get(id)! })) };
  }

  const legacy: TransportProvider = {
    async searchPlaces({ keyword }) {
      return stations.filter(s => s.name.includes(keyword.trim())).map(s => ({ ...s }));
    },
    async findHubs({ placeId }) {
      return (hubs.get(placeId) ?? []).map(h => ({ ...h }));
    },
    async getSchedules(q) {
      if (unavailable) throw Error('unavailable');
      const { services } = listLinks({ direction: 'outgoing', placeId: q.originId,
        from: q.departureFrom, to: q.departureTo, asOf: new Date(now()).toISOString() });
      // v1 无余票字段，仅返回本次人数已满足的票种。
      return services.filter(s => ticket(s) && s.destinationId === q.destinationId
        && s.availableSeats != null && s.availableSeats >= travelers)
        .map(s => asTrip(byTicket.get(ticketId(s))!));
    },
    async getConnections(queries) {
      const at = now();
      return queries.map(q => {
        const routes = (outgoing.get(q.originId) ?? []).filter(s =>
          !ticket(s) && s.destinationId === q.destinationId && instant(s.validUntil) > at &&
          (q.arriveBy !== undefined ? instant(s.arrival) <= instant(q.arriveBy)
            : instant(s.departure) >= instant(q.departAfter))
        ).map(s => ({ segments: [asTrip(s)] }));
        return { queryId: q.queryId, status: unavailable ? 'unavailable' as const : 'partial' as const, routes };
      });
    },
    quoteRoute,
  };
  // v1 的时间回调按整分钟取值，向上取整以免低估换乘耗时。
  const timing = {
    beforeCutoffMin: (trip: Trip) => Math.ceil(byTicket.get(trip.id)!.entrySec / 60),
    afterArrivalMin: (trip: Trip) => Math.ceil(byTicket.get(trip.id)!.exitSec / 60),
  };
  return { ...legacy, timing, listLinks, readOutgoing };
}
