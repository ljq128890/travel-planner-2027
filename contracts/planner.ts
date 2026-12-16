import { Type, type Static } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { RouteQuoteSchema } from './transport.js';
import {
  CountSchema, DateTimeSchema, ModeSchema, NullableFenSchema,
  PlaceSchema, PositiveCountSchema, TextSchema,
} from './common.js';

const WeightSchema = Type.Number({ minimum: 0 });
export const PlanRequestSchema = Type.Object({
  origin: PlaceSchema,
  destination: PlaceSchema,
  departure: DateTimeSchema,
  travelers: PositiveCountSchema,
  bagsByTraveler: Type.Array(CountSchema, { minItems: 1 }),
  constraints: Type.Object({
    maxTotalCostFen: NullableFenSchema,
    maxTransfers: Type.Union([CountSchema, Type.Null()]),
    latestArrival: Type.Union([DateTimeSchema, Type.Null()]),
  }, { additionalProperties: false }),
  preferences: Type.Object({
    cost: WeightSchema,
    duration: WeightSchema,
    transfers: WeightSchema,
  }, { additionalProperties: false }),
}, { additionalProperties: false });
export type PlanRequest = Static<typeof PlanRequestSchema>;

export const SegmentSchema = Type.Object({
  mode: ModeSchema,
  from: TextSchema,
  to: TextSchema,
  originId: TextSchema,
  destinationId: TextSchema,
  departure: DateTimeSchema,
  arrival: DateTimeSchema,
  costFen: NullableFenSchema,
  source: TextSchema,
}, { additionalProperties: false });
export type Segment = Static<typeof SegmentSchema>;

export const TransferWarningSchema = Type.Union([
  Type.Object({
    type: Type.Literal('tight_transfer'),
    marginMin: CountSchema,
    message: TextSchema,
  }, { additionalProperties: false }),
  Type.Object({
    type: Type.Union([Type.Literal('last_service'), Type.Literal('taxi_availability')]),
    message: TextSchema,
  }, { additionalProperties: false }),
]);
export type TransferWarning = Static<typeof TransferWarningSchema>;

export const PlannedRouteSchema = Type.Object({
  routeId: TextSchema,
  departure: DateTimeSchema,
  arrival: DateTimeSchema,
  durationMin: PositiveCountSchema,
  totalCostFen: NullableFenSchema,
  perPersonCostFen: NullableFenSchema,
  quote: Type.Optional(RouteQuoteSchema),
  transfers: CountSchema,
  segments: Type.Array(SegmentSchema, { minItems: 1 }),
  warnings: Type.Array(TransferWarningSchema),
}, { additionalProperties: false });
export type PlannedRoute = Static<typeof PlannedRouteSchema>;

export const PlanResponseSchema = Type.Object({
  status: Type.Union([
    Type.Literal('ok'), Type.Literal('no_route'), Type.Literal('partial'),
    Type.Literal('invalid_input'), Type.Literal('unavailable'),
  ]),
  routes: Type.Array(PlannedRouteSchema),
  reason: Type.Optional(TextSchema),
}, { additionalProperties: false });
export type PlanResponse = Static<typeof PlanResponseSchema>;

export function parsePlanRequest(value: unknown): PlanRequest {
  if (!Value.Check(PlanRequestSchema, value)) throw new TypeError('出行查询字段不符合 v1 契约');
  if (value.travelers !== value.bagsByTraveler.length) {
    throw new TypeError('bagsByTraveler 必须按 travelers 每人填写一项');
  }
  const { cost, duration, transfers } = value.preferences;
  if (cost === 0 && duration === 0 && transfers === 0) {
    throw new TypeError('至少一个偏好权重应大于零');
  }
  if (value.constraints.latestArrival !== null &&
      Date.parse(value.constraints.latestArrival) <= Date.parse(value.departure)) {
    throw new TypeError('最晚到达时间应晚于出发时间');
  }
  return value;
}

export function parsePlanResponse(value: unknown): PlanResponse {
  if (!Value.Check(PlanResponseSchema, value)) throw new TypeError('路线结果字段不符合 v1 契约');
  if (value.status === 'ok' && value.routes.length === 0) {
    throw new TypeError('ok 必须包含可用路线');
  }
  if (value.status !== 'ok' && value.status !== 'partial' && value.routes.length > 0) {
    throw new TypeError('当前状态下 routes 应为空数组');
  }
  for (const route of value.routes) {
    if (Date.parse(route.arrival) <= Date.parse(route.departure) ||
        route.segments.some((s) => Date.parse(s.arrival) <= Date.parse(s.departure))) {
      throw new TypeError('路线及各段的到达时间应晚于出发时间');
    }
    if (route.segments.some((s,i,list) => i > 0 && Date.parse(s.departure) < Date.parse(list[i-1].arrival))) {
      throw new TypeError('相邻行程时间重叠');
    }
    if (Date.parse(route.segments[0].departure) !== Date.parse(route.departure)
        || Date.parse(route.segments.at(-1)!.arrival) !== Date.parse(route.arrival)
        || Math.ceil((Date.parse(route.arrival) - Date.parse(route.departure)) / 60000) !== route.durationMin) {
      throw new TypeError('整条路线起止时间或耗时与分段不一致');
    }
    if (route.quote && (route.totalCostFen !== route.quote.totalCostFen ||
        route.perPersonCostFen !== route.quote.perPersonCostFen)) {
      throw new TypeError('路线金额与明细不符');
    }
  }
  return value;
}
