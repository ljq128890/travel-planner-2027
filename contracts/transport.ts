import { Type, type Static } from '@sinclair/typebox';
import {
  CountSchema, DateTimeSchema, FareUnitSchema, ModeSchema, NullableFenSchema,
  PositiveCountSchema, TextSchema, type Place,
} from './common.js';

export interface PlaceQuery { keyword: string }
export interface HubQuery { placeId: string }
export interface Hub extends Place { kind: 'airport' | 'rail_station' | 'bus_station' }
export interface Traveler { checkedBags: number }

export interface ScheduleQuery {
  originId: string;
  destinationId: string;
  departureFrom: string;
  departureTo: string;
}

export const TripSchema = Type.Object({
  id: TextSchema,
  mode: ModeSchema,
  originId: TextSchema,
  destinationId: TextSchema,
  departure: DateTimeSchema,
  arrival: DateTimeSchema,
  fareFen: NullableFenSchema,
  fareUnit: FareUnitSchema,
  source: TextSchema,
  validUntil: DateTimeSchema,
  boardingCutoff: Type.Optional(DateTimeSchema),
  lastService: Type.Optional(Type.Boolean()),
  capacity: Type.Optional(PositiveCountSchema),
  includedBags: Type.Optional(CountSchema),
  extraBagFen: Type.Optional(NullableFenSchema),
}, { additionalProperties: false });
export type Trip = Static<typeof TripSchema>;
export interface RouteCandidate { segments: Trip[] }

// 去程查最迟抵达，落地后查最早出发。批量调用按 queryId 匹配，不能依赖返回顺序。
export type ConnectionQuery = {
  queryId: string;
  originId: string;
  destinationId: string;
} & (
  | { arriveBy: string; departAfter?: never }
  | { departAfter: string; arriveBy?: never }
);
export interface ConnectionResult {
  queryId: string;
  status: 'ok' | 'no_route' | 'partial' | 'unavailable';
  routes: RouteCandidate[];
}

export const RouteQuoteSchema = Type.Object({
  totalCostFen: NullableFenSchema,
  perPersonCostFen: NullableFenSchema,
  ticketCostFen: NullableFenSchema,
  baggageCostFen: NullableFenSchema,
  connectionCostFen: NullableFenSchema,
  complete: Type.Boolean(),
}, { additionalProperties: false });
export type RouteQuote = Static<typeof RouteQuoteSchema>;

export interface TransportProvider {
  searchPlaces(query: PlaceQuery): Promise<Place[]>;
  findHubs(query: HubQuery): Promise<Hub[]>;
  getSchedules(query: ScheduleQuery): Promise<Trip[]>;
  getConnections(queries: ConnectionQuery[]): Promise<ConnectionResult[]>;
  quoteRoute(route: RouteCandidate, travelers: Traveler[]): RouteQuote;
}
